import { KeySet } from '@/types/keyset/core';
import { ApplicationSettingsTypes } from '@/types/settings/application-settings';
import { KeyManageType, TimerSetting } from '@/types/timing';
import { WorkerMessage, WorkerResponse } from '@/workers/timing/types/session-recorder-worker-messaging';
import {
  KeyProcessedPayload,
  SessionEndedPayload,
  SystemEventPayload,
  TimerUpdatePayload,
} from '@/workers/timing/types/session-recorder-worker-payloads';
import { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { toast } from 'sonner';
import { SavedSettings } from './dtos/session-settings';
import { SavedSessionResult } from './dtos/session-results';
import { UseMutationResult } from '@tanstack/react-query';
import { ModifiedSessionResult } from '@/types/storage';
import { RunningStateOptions } from '@/types/session';
import { RouterHistory } from '@tanstack/react-router';

/**
 * Handles incoming messages from the session recorder worker, updating state and processing session end logic as needed.
 *
 * @param event - The message event received from the worker, containing the type of message and associated payload.
 * @param param1 - An object containing various state management functions, refs, and data needed to handle the worker messages appropriately.
 * @returns void
 */
export function handleMessageChannel(
  event: MessageEvent<WorkerResponse>,
  {
    pendingTimerUpdate,
    specialKeyTimers,
    activeSpecialKey,
    scheduleUIUpdate,
  }: {
    pendingTimerUpdate: MutableRefObject<TimerUpdatePayload | null>;
    specialKeyTimers: MutableRefObject<Record<string, number>>;
    activeSpecialKey: MutableRefObject<string | null>;
    scheduleUIUpdate: () => void;
  },
) {
  const { type, payload } = event.data;

  if (type === 'HIGH_FREQ_UPDATE' && payload) {
    pendingTimerUpdate.current = payload as TimerUpdatePayload;
    // Update special key timers
    if (payload.specialKeyTimers) {
      specialKeyTimers.current = payload.specialKeyTimers;
    }
    if (payload.activeSpecialKey !== undefined) {
      activeSpecialKey.current = payload.activeSpecialKey;
    }
    scheduleUIUpdate();
  }
}

/**
 * Handles the logic for when a session ends, including saving results, updating state, and navigating based on user settings.
 *
 * @param event - The message event received from the worker indicating the session has ended, containing the reason and final session data.
 * @param param1 - An object containing various state management functions, refs, and data needed to process the session end logic appropriately.
 * @returns void
 */
export function handleWorkerMessage(
  event: MessageEvent<WorkerResponse>,
  {
    Group,
    Individual,
    Evaluation,
    Keyset,
    Settings,
    Handle,
    ApplicationSettings,
    mutateSessionOutcomes,
    mutateSettings,
    history,
    displayConditionalNotification,
    setRunningState,
    setStartTime,
    wakelockRef,
    endingProcessedRef,
    pendingTimerUpdate,
    specialKeyTimers,
    activeSpecialKey,
    scheduleUIUpdate,
    setKeysPressed,
    activeTimerRef,
    comments,
  }: {
    Group: string;
    Individual: string;
    Evaluation: string;
    Keyset: KeySet;
    Settings: SavedSettings;
    Handle: FileSystemDirectoryHandle;
    ApplicationSettings: ApplicationSettingsTypes;
    mutateSessionOutcomes: UseMutationResult<
      ModifiedSessionResult[],
      Error,
      {
        Group: string;
        Individual: string;
        Evaluation: string;
        Outcomes: ModifiedSessionResult[];
        ConditionRename?: string;
        UpdatedOutcome?: ModifiedSessionResult;
        PriorOutcome?: ModifiedSessionResult;
        NewOutcome?: SavedSessionResult;
        Handle: FileSystemDirectoryHandle;
        Action: 'Delete' | 'EditCondition' | 'Modify' | 'Add';
      },
      unknown
    >;
    mutateSettings: UseMutationResult<
      SavedSettings,
      Error,
      {
        Group: string;
        Individual: string;
        Evaluation: string;
        Settings: SavedSettings;
        Handle: FileSystemDirectoryHandle;
      },
      unknown
    >;
    history: RouterHistory;
    displayConditionalNotification: (
      settings: ApplicationSettingsTypes,
      title: string,
      description: string,
      duration?: number,
      isError?: boolean,
    ) => void;
    setRunningState: Dispatch<SetStateAction<RunningStateOptions>>;
    setStartTime: Dispatch<SetStateAction<Date | null>>;
    wakelockRef: MutableRefObject<WakeLockSentinel | undefined>;
    endingProcessedRef: MutableRefObject<boolean>;
    pendingTimerUpdate: MutableRefObject<TimerUpdatePayload | null>;
    specialKeyTimers: MutableRefObject<Record<string, number>>;
    activeSpecialKey: MutableRefObject<string | null>;
    scheduleUIUpdate: () => void;
    setKeysPressed: Dispatch<SetStateAction<KeyManageType[]>>;
    activeTimerRef: MutableRefObject<TimerSetting>;
    comments?: string;
  },
) {
  const { type, payload } = event.data;

  const getActiveTimerSeconds = (timers: SessionEndedPayload['timers']): number => {
    if (activeSpecialKey.current) {
      return specialKeyTimers.current[activeSpecialKey.current] || 0;
    }

    switch (activeTimerRef.current) {
      case 'Primary':
        return timers.first;
      case 'Secondary':
        return timers.second;
      case 'Tertiary':
        return timers.third;
      default:
        return timers.total;
    }
  };

  const getFinalTimerPayload = (sessionEndPayload: SessionEndedPayload): TimerUpdatePayload => {
    const finalPayload: TimerUpdatePayload = {
      total: sessionEndPayload.timers.total,
      first: sessionEndPayload.timers.first,
      second: sessionEndPayload.timers.second,
      third: sessionEndPayload.timers.third,
      active: getActiveTimerSeconds(sessionEndPayload.timers),
      activeTimer: activeTimerRef.current,
      specialKeyTimers: sessionEndPayload.specialKeyTimers || {},
      activeSpecialKey: activeSpecialKey.current,
    };

    // Clamp the endpoint timer when auto-completed so UI visibly lands on the configured duration.
    if (sessionEndPayload.reason === 'Completed') {
      if (Settings.TimerOption === 'End on Primary Timer') {
        finalPayload.total = Math.max(finalPayload.total, Settings.DurationS);
      } else if (Settings.TimerOption === 'End on Timer #1') {
        finalPayload.first = Math.max(finalPayload.first, Settings.DurationS);
      } else if (Settings.TimerOption === 'End on Timer #2') {
        finalPayload.second = Math.max(finalPayload.second, Settings.DurationS);
      } else if (Settings.TimerOption === 'End on Timer #3') {
        finalPayload.third = Math.max(finalPayload.third, Settings.DurationS);
      } else if (typeof Settings.TimerOption === 'number') {
        const specialKeyName = Keyset.SpecialDurationKeys.find((key) => key.KeyCode === Settings.TimerOption)?.KeyName;
        if (specialKeyName) {
          finalPayload.specialKeyTimers[specialKeyName] = Math.max(
            finalPayload.specialKeyTimers[specialKeyName] || 0,
            Settings.DurationS,
          );
        }
      }

      finalPayload.active = getActiveTimerSeconds({
        total: finalPayload.total,
        first: finalPayload.first,
        second: finalPayload.second,
        third: finalPayload.third,
      });
    }

    return finalPayload;
  };

  switch (type) {
    case 'TIMER_UPDATE':
      // Fallback for when MessageChannel isn't available
      if (payload) {
        pendingTimerUpdate.current = payload as TimerUpdatePayload;
        // Update special key timers
        if (payload.specialKeyTimers) {
          specialKeyTimers.current = payload.specialKeyTimers;
        }
        if (payload.activeSpecialKey !== undefined) {
          activeSpecialKey.current = payload.activeSpecialKey;
        }
        scheduleUIUpdate();
      }
      break;

    case 'KEY_PROCESSED':
      setKeysPressed((prev) => [...prev, (payload as KeyProcessedPayload).key]);
      break;

    case 'KEY_DELETED':
      setKeysPressed((prev) => prev.slice(0, -1));
      break;

    case 'SYSTEM_EVENT': {
      const systemPayload = payload as SystemEventPayload;
      if (systemPayload.events) {
        // System events are handled by worker, we just need to update timer state
      }
      if (systemPayload.activeTimer) {
        activeTimerRef.current = systemPayload.activeTimer;
      }
      if (systemPayload.activeSpecialKey !== undefined) {
        activeSpecialKey.current = systemPayload.activeSpecialKey;
      }
      if (systemPayload.isRunning !== undefined) {
        setRunningState(systemPayload.isRunning ? 'Started' : 'Not Started');
      }
      break;
    }

    case 'SESSION_ENDED':
      if (payload) {
        const sessionEndPayload = payload as SessionEndedPayload;
        const finalTimer = sessionEndPayload.systemKeysPressed.at(-2);
        if (finalTimer?.ScheduleIndicator === 'End') {
          const schedule = finalTimer.KeyScheduleRecording;
          if (schedule === 'Primary' || schedule === 'Secondary' || schedule === 'Tertiary' || schedule === 'Special') {
            activeTimerRef.current = schedule;
            activeSpecialKey.current = schedule === 'Special' ? finalTimer.KeyName : null;
          }
        }
        setKeysPressed(sessionEndPayload.keysPressed);
        specialKeyTimers.current = sessionEndPayload.specialKeyTimers || {};
        pendingTimerUpdate.current = getFinalTimerPayload(sessionEndPayload);
        scheduleUIUpdate();

        handleSessionEnded(payload as SessionEndedPayload, {
          history,
          displayConditionalNotification,
          setRunningState,
          setStartTime,
          ApplicationSettings,
          Keyset,
          endingProcessedRef,
          wakelockRef,
          mutateSessionOutcomes,
          mutateSettings,
          Group,
          Individual,
          Evaluation,
          Handle,
          Settings,
          comments,
        });
      }
      break;
  }
}

/**
 * Handles the logic for when a session ends, including saving results, updating state, and navigating based on user settings.
 *
 * @param payload - The payload received from the worker indicating the session has ended, containing the reason and final session data.
 * @param param1 - An object containing various state management functions, refs, and data needed to process the session end logic appropriately.
 * @returns void
 */
export async function handleSessionEnded(
  payload: SessionEndedPayload,
  {
    Group,
    Individual,
    Evaluation,
    Keyset,
    Settings,
    Handle,
    ApplicationSettings,
    mutateSessionOutcomes,
    mutateSettings,
    history,
    displayConditionalNotification,
    setRunningState,
    setStartTime,
    wakelockRef,
    endingProcessedRef,
    comments,
  }: {
    Group: string;
    Individual: string;
    Evaluation: string;
    Keyset: KeySet;
    Settings: SavedSettings;
    Handle: FileSystemDirectoryHandle;
    ApplicationSettings: ApplicationSettingsTypes;
    mutateSessionOutcomes: UseMutationResult<
      ModifiedSessionResult[],
      Error,
      {
        Group: string;
        Individual: string;
        Evaluation: string;
        Outcomes: ModifiedSessionResult[];
        ConditionRename?: string;
        UpdatedOutcome?: ModifiedSessionResult;
        PriorOutcome?: ModifiedSessionResult;
        NewOutcome?: SavedSessionResult;
        Handle: FileSystemDirectoryHandle;
        Action: 'Delete' | 'EditCondition' | 'Modify' | 'Add';
      },
      unknown
    >;
    mutateSettings: UseMutationResult<
      SavedSettings,
      Error,
      {
        Group: string;
        Individual: string;
        Evaluation: string;
        Settings: SavedSettings;
        Handle: FileSystemDirectoryHandle;
      },
      unknown
    >;
    history: RouterHistory; // Replace with actual type
    displayConditionalNotification: (
      settings: ApplicationSettingsTypes,
      title: string,
      description: string,
      duration?: number,
      isError?: boolean,
    ) => void;
    setRunningState: Dispatch<SetStateAction<RunningStateOptions>>;
    setStartTime: Dispatch<SetStateAction<Date | null>>;
    wakelockRef: MutableRefObject<WakeLockSentinel | undefined>;
    endingProcessedRef: MutableRefObject<boolean>;
    comments?: string;
  },
) {
  const {
    reason,
    keysPressed: finalKeys,
    systemKeysPressed: finalSystemKeys,
    timers,
    specialKeyTimers,
    startTime: sessionStartTime,
  } = payload;

  // Prevent multiple executions for the same session end
  if (endingProcessedRef.current) {
    return;
  }

  endingProcessedRef.current = true;

  const save_output = async () => {
    if (!sessionStartTime) throw new Error('No start time found.');
    if (!payload.endTime || !Number.isFinite(Date.parse(payload.endTime))) throw new Error('Invalid session end time.');

    setRunningState(reason);
    const ended_early = reason === 'Cancelled';
    const sessionStart = new Date(sessionStartTime);
    const sessionEnd = payload.endTime;
    setStartTime(sessionStart);

    const sessionFileToSave = {
      SessionSettings: Settings,
      FrequencyKeyPresses: finalKeys.filter((key: KeyManageType) => key.KeyType === 'Frequency'),
      DurationKeyPresses: finalKeys.filter((key: KeyManageType) => key.KeyType === 'Duration'),
      SystemKeyPresses: finalSystemKeys,
      SessionStart: sessionStart.toJSON(),
      Keyset: Keyset,
      SessionEnd: sessionEnd,
      EndedEarly: ended_early,
      TimerMain: timers.total,
      TimerOne: timers.first,
      TimerTwo: timers.second,
      TimerThree: timers.third,
      SpecialKeyTimers: specialKeyTimers || {},
      ...(comments ? { Comments: comments } : {}),
    } satisfies SavedSessionResult;

    if (wakelockRef.current) wakelockRef.current.release();
    wakelockRef.current = undefined;

    // Each step is tracked so a retry only repeats what has not succeeded (no duplicate outcome rows)
    let outcomeSaved = false;
    let settingsSaved = false;
    let saveInFlight = false;

    const saveSessionResults = async () => {
      if (saveInFlight) return;
      saveInFlight = true;

      try {
        if (!outcomeSaved) {
          await mutateSessionOutcomes.mutateAsync({
            Handle,
            Group,
            Individual,
            Evaluation,
            NewOutcome: sessionFileToSave,
            Outcomes: [],
            Action: 'Add',
          });

          outcomeSaved = true;
        }

        if (!settingsSaved) {
          await mutateSettings.mutateAsync({
            Group,
            Individual,
            Evaluation,
            Handle,
            Settings: {
              ...Settings,
              Session: Settings.Session + 1,
            },
          });

          settingsSaved = true;
        }
      } catch {
        // The session data only lives in this closure, so keep the toast up until the user retries
        toast.error('Error Saving Results', {
          description: 'The session was not saved. Select Retry to try again.',
          duration: Infinity,
          action: {
            label: 'Retry save',
            onClick: () => {
              void saveSessionResults();
            },
          },
        });

        return;
      } finally {
        saveInFlight = false;
      }

      switch (ApplicationSettings.PostSessionBx) {
        case 'AutoAdvance':
          history.go(-1);

          break;

        case 'AwaitInput':
          toast('Session has been recorded.', {
            description: 'Click button to queue session.',
            duration: 60000,
            action: {
              label: 'Load Next Session',
              onClick: () => {
                history.go(-1);
              },
            },
          });

          break;
      }
    };

    await saveSessionResults();
  };

  void save_output().catch(() => {
    displayConditionalNotification(
      ApplicationSettings,
      'Error Saving Results',
      'An error occurred while saving the results. Please try again.',
      3000,
      true,
    );
  });
}

/**
 * Sends a message to the session recorder worker to switch the active timer based on user keypresses, allowing for dynamic timer switching during a session.
 *
 * @param timer - The timer to switch to, which can be 'Primary', 'Secondary', or 'Tertiary'.
 * @param workerRef - A reference to the web worker handling the session recording.
 * @param timestamp - Optional input time in epoch milliseconds for worker-side replay.
 * @returns void
 */
export function switchTimer(
  timer: 'Primary' | 'Secondary' | 'Tertiary',
  workerRef: MutableRefObject<Worker | null>,
  timestamp?: number,
) {
  if (!workerRef.current) return;

  const message: WorkerMessage = {
    type: 'SWITCH_TIMER',
    payload: timestamp === undefined ? { timer } : { timer, timestamp },
  };
  workerRef.current.postMessage(message);
}

/**
 * Sends a message to the session recorder worker to switch to a special key timer based on user keypresses, allowing for dynamic switching to timers associated with specific keys during a session.
 *
 * @param keyName - The name of the special key timer to switch to, which should correspond to a key defined in the Keyset's SpecialDurationKeys.
 * @param workerRef - A reference to the web worker handling the session recording.
 * @param timestamp - Optional input time in epoch milliseconds for worker-side replay.
 * @returns void
 */
export function switchToSpecialKey(
  keyName: string,
  workerRef: MutableRefObject<Worker | null>,
  timestamp?: number,
) {
  if (!workerRef.current) return;

  const message: WorkerMessage = {
    type: 'SWITCH_SPECIAL_KEY',
    payload: timestamp === undefined ? { specialKeyName: keyName } : { specialKeyName: keyName, timestamp },
  };
  workerRef.current.postMessage(message);
}

/**
 * Handles keypress events during a session, sending appropriate messages to the session recorder worker to process key presses, switch timers, or end the session based on user input and the current running state of the session.
 *
 * @param ev - The keyboard event triggered by the user's keypress, which will be processed to determine the appropriate action to take (e.g., processing a key, switching timers, or ending the session).
 * @param param1 - An object containing various state management functions, refs, and data needed to process the keypress logic appropriately based on the current session state and user settings.
 * @returns void
 */
export function SessionProcessKeypress(
  ev: React.KeyboardEvent<HTMLElement>,
  {
    ApplicationSettings,
    Keyset,
    runningState,
    workerRef,
    endingProcessedRef,
    wakelockRef,
    setStartTime,
    history,
    conclusionPendingRef,
    requestConclusion,
    sessionFinishedRef,
  }: {
    ApplicationSettings: ApplicationSettingsTypes;
    Keyset: KeySet;
    runningState: RunningStateOptions;
    workerRef: MutableRefObject<Worker | null>;
    endingProcessedRef: MutableRefObject<boolean>;
    wakelockRef: MutableRefObject<WakeLockSentinel | undefined>;

    setStartTime: Dispatch<SetStateAction<Date | null>>;
    history: RouterHistory;
    conclusionPendingRef: MutableRefObject<boolean>;
    requestConclusion: (timestamp: number) => void;
    sessionFinishedRef: MutableRefObject<boolean>;
  },
) {
  if (ev.repeat) return;

  if (conclusionPendingRef.current) return;
  if (endingProcessedRef.current && runningState === 'Started') return;

  // A confirmation dialog owns the keyboard while an early-ended session awaits a save/discard decision
  if (runningState === 'Cancelled') return;

  if (ev.key === ' ') ev.preventDefault();

  if (runningState === 'Not Started') {
    if (ev.key === 'Escape') history.go(-1);

    if (ev.key === 'Enter') {
      if (!workerRef.current) return;

      // Reset the ending processed flag for new session
      endingProcessedRef.current = false;

      // Start session in worker
      const message: WorkerMessage = {
        type: 'START_SESSION',
      };
      workerRef.current.postMessage(message);

      setStartTime(new Date());

      // Request wake-lock
      const request_wake_lock = async () => {
        if (navigator && navigator.wakeLock) {
          try {
            const sentinel = await navigator.wakeLock.request('screen');

            // Session may have ended while the request was pending
            if (endingProcessedRef.current || sessionFinishedRef.current) {
              await sentinel.release();
            } else {
              wakelockRef.current = sentinel;
            }
          } catch {
            // Wake lock is best-effort (e.g., denied when the tab is hidden)
          }
        }
      };

      request_wake_lock();

      toast('Session started recording.', {
        dismissible: true,
      });
    }

    return;
  }

  // Allow escape to go back after a successful session completion
  if (runningState === 'Completed') {
    if (ev.key === 'Escape') {
      history.go(-1);
      return;
    }
  }

  if (!workerRef.current) return;

  const now = performance.now();
  const eventTime = Number.isFinite(ev.timeStamp) && ev.timeStamp >= 0 && ev.timeStamp <= now ? ev.timeStamp : now;
  const timestamp = performance.timeOrigin + eventTime;
  if (ev.key === 'Escape') {
    requestConclusion(timestamp);
    return;
  }

  if (ev.key === 'z') {
    // Allow switch to Primary from any current state
    switchTimer('Primary', workerRef, timestamp);
    return;
  }

  if (ev.key === 'x' && ApplicationSettings.TimerTwoDisplay === 'show') {
    // Allow switch to Secondary from any current state
    switchTimer('Secondary', workerRef, timestamp);
    return;
  }

  if (ev.key === 'c' && ApplicationSettings.TimerThreeDisplay === 'show') {
    // Allow switch to Tertiary from any current state
    switchTimer('Tertiary', workerRef, timestamp);
    return;
  }

  // Handle special duration key switches (using actual key names)
  if (runningState === 'Started') {
    const specialKeys = Keyset.SpecialDurationKeys;
    const matchingSpecialKey = specialKeys.find((key) => key.KeyName.toLowerCase() === ev.key.toLowerCase());

    if (matchingSpecialKey) {
      // Switch to special key timer
      switchToSpecialKey(matchingSpecialKey.KeyName, workerRef, timestamp);
      return;
    }
  }

  if (ev.key === 'Backspace' || ev.key === 'Delete') {
    const message: WorkerMessage = {
      type: 'DELETE_LAST_KEY',
      payload: { timestamp },
    };
    workerRef.current.postMessage(message);
    return;
  }

  // Send key press to worker for processing
  const message: WorkerMessage = {
    type: 'PROCESS_KEY',
    payload: {
      keyName: ev.key,
      keyCode: ev.keyCode,
      timestamp,
    },
  };
  workerRef.current.postMessage(message);
}
