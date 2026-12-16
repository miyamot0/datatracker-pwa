import { useEventListener } from '@/components/elements/behavior/event-listeners';
import { SavedSettings } from '@/lib/dtos/session-settings';
import { KeySet } from '@/types/keyset/core';
import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { KeyManageType, TimerSetting } from '@/types/timing';
import SessionRecorderWorker from '@/workers/timing/session-recorder-worker.ts?worker';
import SessionRecorderInstructions from './ui-instructions';
import KeyHistoryListing from './ui-key-listing';
import { displayConditionalNotification } from '@/lib/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { mutationSettingsParams } from '@/queries/session/mutate-session-params';
import { useRouter } from '@tanstack/react-router';
import { mutationSettingsOutcomes } from '@/queries/outcomes/mutate-session-outcomes';
import { SessionEndedPayload, TimerUpdatePayload } from '@/workers/timing/types/session-recorder-worker-payloads';
import { WorkerMessage, WorkerResponse } from '@/workers/timing/types/session-recorder-worker-messaging';
import { ApplicationSettingsTypes } from '@/types/settings/application-settings';
import SessionRecorderFrequencyTallies from './ui-counts-frequency';
import SessionRecorderDurationTallies from './ui-counts-duration';
import SessionHeaderComponent from '../subpanels/header-component';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatTimeOfDay } from '@/lib/time';
import { handleMessageChannel, handleWorkerMessage, SessionProcessKeypress } from '@/lib/session-keypress';
import { RunningStateOptions } from '@/types/session';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

type Props = {
  Group: string;
  Individual: string;
  Evaluation: string;
  Keyset: KeySet;
  Settings: SavedSettings;
  Handle: FileSystemDirectoryHandle;
  ApplicationSettings: ApplicationSettingsTypes;
};

type Conclusion = {
  snapshot?: SessionEndedPayload;
  completed?: SessionEndedPayload;
  decision?: 'save' | 'discard' | 'resume';
  snapshotFailed?: boolean;
  comment?: string;
};

export default function SessionRecorderInterface({
  Group,
  Individual,
  Evaluation,
  Keyset,
  Settings,
  Handle,
  ApplicationSettings,
}: Props) {
  const router = useRouter();
  const { history } = router;
  const queryClient = useQueryClient();

  const [keysPressed, setKeysPressed] = useState<KeyManageType[]>([]);

  const workerRef = useRef<Worker | null>(null);
  const messageChannelRef = useRef<MessageChannel | null>(null);

  const animationFrameRef = useRef<number | undefined>(undefined);

  const mutateSessionOutcomes = useMutation({
    mutationFn: mutationSettingsOutcomes,
    onSuccess: async (data) => {
      queryClient.setQueryData(['/', Group, Individual, Evaluation, 'outcomes'], data);

      // Invalidate other routes with results
      await router.invalidate({
        filter: (match) =>
          match.routeId === '/session/$group/$individual/$evaluation/history/' ||
          match.routeId === '/session/$group/$individual/$evaluation/proportion' ||
          match.routeId === '/session/$group/$individual/$evaluation/rate' ||
          match.routeId === '/session/$group/$individual/$evaluation/reli' ||
          match.routeId === '/session/$group/$individual/$evaluation/view',
        sync: false,
      });
    },
  });

  const mutateSettings = useMutation({
    mutationFn: mutationSettingsParams,
    onSuccess: (data) => {
      queryClient.setQueryData(['/', Group, Individual, Evaluation, 'settings'], data);
    },
  });

  const [conclusionOpen, setConclusionOpen] = useState(false);
  const [completionOpen, setCompletionOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [snapshotUnavailable, setSnapshotUnavailable] = useState(false);
  const commentRef = useRef('');
  const commentModeRef = useRef(ApplicationSettings.SessionCommentMode);
  commentModeRef.current = ApplicationSettings.SessionCommentMode;
  const conclusionPendingRef = useRef(false);
  const conclusionRef = useRef<Conclusion | null>(null);
  const completedPromptRef = useRef<SessionEndedPayload | null>(null);
  const sessionFinishedRef = useRef(false);
  const finalizeRef = useRef<((payload: SessionEndedPayload, comments?: string) => void) | null>(null);

  // Timer state managed by worker, but we keep refs for UI updates
  const secondsElapsedTotal = useRef<number>(0);
  const secondsElapsedFirst = useRef<number>(0);
  const secondsElapsedSecond = useRef<number>(0);
  const secondsElapsedThird = useRef<number>(0);
  const secondsElapsedActive = useRef<number>(0);

  // Pending state for updates
  const pendingTimerUpdate = useRef<TimerUpdatePayload | null>(null);

  // Special key timer state
  const specialKeyTimers = useRef<Record<string, number>>({});
  const activeSpecialKey = useRef<string | null>(null);

  const wakelockRef = useRef<WakeLockSentinel | undefined>(undefined);
  const endingProcessedRef = useRef<boolean>(false);

  const [runningState, setRunningState] = useState<RunningStateOptions>('Not Started');
  const [, setStartTime] = useState<Date | null>(null);
  const activeTimerRef = useRef<TimerSetting>('Stopped');
  const [, forceUpdate] = useState({});

  const updateComment = useCallback((value: string) => {
    commentRef.current = value;
    setComment(value);
  }, []);

  const finishResult = useCallback((result: SessionEndedPayload, draft?: string) => {
    const mode = commentModeRef.current;
    if (result.reason === 'Completed' && mode === 'always') {
      completedPromptRef.current = result;
      conclusionPendingRef.current = true;
      updateComment(draft ?? '');
      setCompletionOpen(true);
      return;
    }

    const comments = result.reason === 'Cancelled' && (mode === 'ended_early' || mode === 'always')
      && draft?.trim() ? draft : undefined;
    finalizeRef.current?.(result, comments);
    conclusionPendingRef.current = false;
    updateComment('');
  }, [updateComment]);

  /**
   * Applies a pending decision once its required snapshot or completion is available.
   * Resume leaves the worker running unless automatic completion already occurred.
   */
  const resolveConclusion = useCallback(() => {
    const pending = conclusionRef.current;
    if (!pending?.decision) return;
    if (pending.decision === 'save' && !pending.snapshot) return;
    if (pending.decision === 'resume' && !pending.snapshot && !pending.snapshotFailed) return;

    conclusionRef.current = null;
    if (pending.decision === 'resume' && !pending.completed) {
      conclusionPendingRef.current = false;
      updateComment('');
      return;
    }

    if (pending.decision === 'discard') {
      endingProcessedRef.current = true;
      sessionFinishedRef.current = true;
      workerRef.current?.postMessage({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } } satisfies WorkerMessage);
      if (wakelockRef.current) void wakelockRef.current.release();
      wakelockRef.current = undefined;
      history.go(-1);
      return;
    }

    const result = pending.decision === 'save' ? pending.snapshot : pending.completed;
    if (result) {
      if (!pending.completed) {
        sessionFinishedRef.current = true;
        workerRef.current?.postMessage({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } } satisfies WorkerMessage);
      }
      finishResult(result, pending.comment);
    }
  }, [finishResult, history, updateComment]);

  /** Records one dialog decision and defers resolution until dismissal has begun. */
  const chooseConclusion = useCallback((decision: Conclusion['decision']) => {
    const pending = conclusionRef.current;
    if (!pending || pending.decision) return;
    pending.decision = decision;
    pending.comment = commentRef.current;
    setConclusionOpen(false);
    // Let the dialog finish dismissing before allowing recorder input again.
    queueMicrotask(resolveConclusion);
  }, [resolveConclusion]);

  /** Gates recorder input and requests a snapshot at the Escape time in epoch milliseconds. */
  const requestConclusion = useCallback((timestamp: number) => {
    if (conclusionPendingRef.current || !workerRef.current) return;
    conclusionPendingRef.current = true;
    conclusionRef.current = {};
    updateComment('');
    setSnapshotUnavailable(false);
    setConclusionOpen(true);
    workerRef.current.postMessage({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp } } satisfies WorkerMessage);
  }, [updateComment]);

  const saveCompleted = useCallback(() => {
    const result = completedPromptRef.current;
    if (!result) return;
    completedPromptRef.current = null;
    setCompletionOpen(false);
    finalizeRef.current?.(result, commentRef.current.trim() ? commentRef.current : undefined);
    conclusionPendingRef.current = false;
    updateComment('');
  }, [updateComment]);

  // Experimental: Pool all worker updates, since we only need one update within in frame  
  const scheduleUIUpdate = () => {
    if (animationFrameRef.current) return;

    animationFrameRef.current = requestAnimationFrame(() => {
      animationFrameRef.current = undefined;

      const update = pendingTimerUpdate.current;
      if (!update) return;

      secondsElapsedTotal.current = update.total;
      secondsElapsedFirst.current = update.first;
      secondsElapsedSecond.current = update.second;
      secondsElapsedThird.current = update.third;
      secondsElapsedActive.current = update.active;
      activeTimerRef.current = update.activeTimer;

      pendingTimerUpdate.current = null;
      forceUpdate({});
    });
  };

  // Per handlers; workers to pull from here to avoid stale props
  const latestProps = useRef({
    ApplicationSettings,
    Group,
    Individual,
    Evaluation,
    Handle,
    history,
    mutateSessionOutcomes,
    mutateSettings,
  });

  useEffect(() => {
    latestProps.current = {
      ApplicationSettings,
      Group,
      Individual,
      Evaluation,
      Handle,
      history,
      mutateSessionOutcomes,
      mutateSettings,
    };
  });

  // Initialize worker and handle cleanup
  useEffect(() => {
    // Create worker instance
    workerRef.current = new SessionRecorderWorker();

    // Set up MessageChannel for high-frequency updates
    messageChannelRef.current = new MessageChannel();
    const setupMessage: WorkerMessage = {
      type: 'SETUP_CHANNEL',
      ports: [messageChannelRef.current.port2],
    };
    workerRef.current.postMessage(setupMessage, [messageChannelRef.current.port2]);

    // Initialize worker with settings and keyset
    const initMessage: WorkerMessage = {
      type: 'INIT',
      payload: { settings: Settings, keyset: Keyset, uiPollingInterval: ApplicationSettings.RecorderPolling },
    };

    workerRef.current.postMessage(initMessage);

    messageChannelRef.current.port1.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (endingProcessedRef.current || conclusionRef.current?.completed || completedPromptRef.current) return;
      handleMessageChannel(event, {
        pendingTimerUpdate,
        specialKeyTimers,
        activeSpecialKey,
        scheduleUIUpdate,
      });
    };

    const dispatchMessage = (event: MessageEvent<WorkerResponse>, comments?: string) =>
      handleWorkerMessage(event, {
        ...latestProps.current,
        displayConditionalNotification,
        setRunningState,
        setStartTime,
        Keyset,
        endingProcessedRef,
        wakelockRef,
        Settings,
        pendingTimerUpdate,
        specialKeyTimers,
        activeSpecialKey,
        scheduleUIUpdate,
        setKeysPressed,
        activeTimerRef,
        comments,
      });

    finalizeRef.current = (payload, comments) => {
      pendingTimerUpdate.current = null;
      dispatchMessage({ data: { type: 'SESSION_ENDED', payload } } as MessageEvent<WorkerResponse>, comments);
    };

    workerRef.current.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const { type, payload } = event.data;
      if (endingProcessedRef.current) return;
      if (completedPromptRef.current) return;
      if (type === 'AUTO_END_PENDING') {
        workerRef.current?.postMessage({ type: 'CONFIRM_AUTO_END' } satisfies WorkerMessage);
        return;
      }
      const pending = conclusionRef.current;
      if (type === 'SESSION_ENDED' && payload?.reason === 'Completed') {
        sessionFinishedRef.current = true;
        if (wakelockRef.current) void wakelockRef.current.release();
        wakelockRef.current = undefined;
      }
      if (type === 'SESSION_END_SNAPSHOT') {
        if (pending && payload) {
          pending.snapshot = payload as SessionEndedPayload;
          setSnapshotUnavailable(false);
          resolveConclusion();
        }
        return;
      }
      if (type === 'SESSION_END_SNAPSHOT_ERROR' && pending) {
        pending.snapshotFailed = true;
        if (pending.completed) {
          pending.snapshot = pending.completed;
          displayConditionalNotification(
            latestProps.current.ApplicationSettings,
            'Session already completed',
            'The session reached its endpoint before Escape. Save Results will save the completed session.',
            Infinity,
            true,
          );
        } else {
          setSnapshotUnavailable(true);
          if (pending.decision === 'save') {
            pending.decision = undefined;
            setConclusionOpen(true);
          }
          displayConditionalNotification(
            latestProps.current.ApplicationSettings,
            'Session snapshot unavailable',
            'The early result could not be captured. Resume or discard the session.',
            Infinity,
            true,
          );
        }
        resolveConclusion();
        return;
      }
      if (type === 'SESSION_ENDED' && pending && payload) {
        pending.completed = payload as SessionEndedPayload;
        if (pending.snapshotFailed) {
          pending.snapshot = pending.completed;
          setSnapshotUnavailable(false);
          displayConditionalNotification(
            latestProps.current.ApplicationSettings,
            'Session completed',
            'The early snapshot was unavailable. Save Results will save the completed session.',
            Infinity,
            true,
          );
        }
        resolveConclusion();
        return;
      }
      if (type === 'SESSION_ENDED' && payload?.reason === 'Completed' && commentModeRef.current === 'always') {
        finishResult(payload as SessionEndedPayload);
        return;
      }
      dispatchMessage(event);
    };

    workerRef.current.onerror = () => {
      if (conclusionRef.current) {
        conclusionRef.current.decision = undefined;
        if (!conclusionRef.current.snapshot) {
          conclusionRef.current.snapshotFailed = true;
          setSnapshotUnavailable(true);
        }
        setConclusionOpen(true);
      }
      displayConditionalNotification(
        latestProps.current.ApplicationSettings,
        'Recorder error',
        'The session recorder encountered an error. Session data may not be recoverable.',
        Infinity,
        true,
      );
    };

    // Cleanup worker on unmount
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      messageChannelRef.current?.port1.close();
      messageChannelRef.current = null;
      finalizeRef.current = null;
      conclusionRef.current = null;
      completedPromptRef.current = null;
      workerRef.current?.terminate();
      workerRef.current = null;
      if (wakelockRef.current) {
        wakelockRef.current.release();
        wakelockRef.current = undefined;
      }
    };
  }, [Settings, Keyset, ApplicationSettings.RecorderPolling, finishResult, resolveConclusion]);

  useEventListener('keydown', (ev: React.KeyboardEvent<HTMLElement>) =>
    SessionProcessKeypress(ev, {
      runningState,
      workerRef,
      setStartTime,
      ApplicationSettings,
      Keyset,
      endingProcessedRef,
      wakelockRef,
      history,
      conclusionPendingRef,
      sessionFinishedRef,
      requestConclusion,
    }),
  );

  const keySetSpecialKeys = Keyset.SpecialDurationKeys;

  const totalDurationKeys = useMemo(
    () => [...Keyset.DurationKeys, ...Keyset.ScorableDurationKeys],
    [Keyset],
  );

  // Count of active duration keys (keys with odd press counts)
  const activeDurationKeysCount = useMemo(() => {
    const pressCounts = new Map<number, number>();
    for (const pressedKey of keysPressed) {
      pressCounts.set(pressedKey.KeyCode, (pressCounts.get(pressedKey.KeyCode) ?? 0) + 1);
    }

    return totalDurationKeys.filter((key) => (pressCounts.get(key.KeyCode) ?? 0) % 2 === 1).length;
  }, [totalDurationKeys, keysPressed]);

  const HeaderComponent = useMemo(() => {
    return <SessionHeaderComponent Settings={Settings} RunningState={runningState} KeySet={Keyset} />;
  }, [Settings, runningState, Keyset]);

  // Active duration keys display a live running time, so the tallies must re-render with each timer update
  const liveDurationTick = activeDurationKeysCount > 0 ? secondsElapsedTotal.current : null;

  const DurationCountsSummary = useMemo(() => {
    if (totalDurationKeys.length === 0) return null;

    return <SessionRecorderDurationTallies Keyset={Keyset} KeysPressed={keysPressed} Settings={ApplicationSettings} />;
  }, [Keyset, keysPressed, ApplicationSettings, liveDurationTick]);

  const FrequencyCountsSummary = useMemo(() => {
    return <SessionRecorderFrequencyTallies Keyset={Keyset} KeysPressed={keysPressed} Settings={ApplicationSettings} />;
  }, [Keyset, keysPressed, ApplicationSettings]);

  const SessionInstructions = useMemo(() => {
    return (
      <SessionRecorderInstructions
        {...{ Evaluation, Settings, AppSettings: ApplicationSettings }}
        KeySetSpecialKeys={keySetSpecialKeys}
      />
    );
  }, [Evaluation, Settings, keySetSpecialKeys, ApplicationSettings]);

  const KeysPressedHistory = useMemo(() => {
    return (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="h-9">Key</TableHead>
            <TableHead className="h-9">Description</TableHead>
            <TableHead className="h-9">Schedule</TableHead>
            <TableHead className="h-9">Time</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {keysPressed
            .slice(-5)
            .reverse()
            .map((key, index) => (
              <TableRow
                key={`${key.KeyType}-${key.KeyCode}-${key.TimePressed.toUTCString()}-${index}`}
                className="text-sm"
              >
                <TableCell className="h-9 py-0">{key.KeyName}</TableCell>
                <TableCell className="h-9 py-0">{key.KeyDescription}</TableCell>
                <TableCell className="h-9 py-0">{key.KeyScheduleRecording}</TableCell>
                <TableCell className="h-9 py-0">
                  {formatTimeOfDay(key.TimePressed)} ({key.TimeIntoSession.toFixed(2)}s)
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    );
  }, [keysPressed]);

  return (
    <div className="flex flex-col w-full gap-4">
      {HeaderComponent}
      <Dialog open={conclusionOpen} onOpenChange={(open) => { if (!open) chooseConclusion('resume'); }}>
        <DialogContent
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            chooseConclusion('resume');
          }}
        >
          <DialogHeader>
            <DialogTitle>End Session?</DialogTitle>
            <DialogDescription>
              Timers and active durations continue while this dialog is open, but keys are not recorded. Save Results keeps the data as of the first Escape, Resume continues the session, Discard deletes it. If the session reaches its limit, Resume continues with the completed session.
            </DialogDescription>
          </DialogHeader>
          {(ApplicationSettings.SessionCommentMode === 'ended_early' || ApplicationSettings.SessionCommentMode === 'always') && (
            <div className="grid gap-2">
              <label htmlFor="early-session-comment">Comment (optional)</label>
              <Textarea id="early-session-comment" value={comment} onChange={(event) => updateComment(event.target.value)} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => chooseConclusion('resume')}>Resume</Button>
            <Button type="button" variant="destructive" onClick={() => chooseConclusion('discard')}>Discard</Button>
            <Button type="button" disabled={snapshotUnavailable} onClick={() => chooseConclusion('save')}>Save Results</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={completionOpen}>
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>Session Completed</DialogTitle>
            <DialogDescription>Add an optional comment before saving the completed session.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <label htmlFor="completed-session-comment">Comment (optional)</label>
            <Textarea id="completed-session-comment" value={comment} onChange={(event) => updateComment(event.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" onClick={saveCompleted}>Save Results</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div
        className={cn('grid grid-cols-2 w-full gap-4 select-none', {
          'grid-cols-1': DurationCountsSummary === null,
        })}
      >
        {FrequencyCountsSummary}
        {DurationCountsSummary}
      </div>

      <div className="grid grid-cols-2 w-full gap-4 select-none">
        {SessionInstructions}

        <div className="w-full flex flex-col gap-0 border rounded shadow-xl bg-card">
          <div className="w-full text-center my-2 text-sm font-bold">Session Measurements</div>

          <hr className="mb-2" />

          <KeyHistoryListing
            KeySetSpecialKeys={keySetSpecialKeys}
            SpecialKeyTimers={specialKeyTimers.current}
            SecondsElapsed={secondsElapsedTotal.current}
            SecondsElapsedFirst={secondsElapsedFirst.current}
            SecondsElapsedSecond={secondsElapsedSecond.current}
            SecondsElapsedThird={secondsElapsedThird.current}
            SecondsElapsedDelta={secondsElapsedActive.current}
            ActiveTimer={activeTimerRef.current}
            ActiveSpecialTimer={activeSpecialKey.current}
            Running={runningState === 'Started'}
            AppSettings={ApplicationSettings}
          />

          <hr />
          {KeysPressedHistory}
        </div>
      </div>
    </div>
  );
}
