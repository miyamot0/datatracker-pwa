// @ts-nocheck
import React from 'react';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const mockQuerySetData = vi.hoisted(() => vi.fn());
const mockQueryInvalidate = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const mockRouter = vi.hoisted(() => ({
  history: { go: vi.fn() },
  options: {},
  invalidate: vi.fn().mockResolvedValue(undefined),
}));

const mutationConfigs = vi.hoisted(() => [] as any[]);
const mutationFns = vi.hoisted(() => [] as any[]);

const workerInstances = vi.hoisted(() => [] as any[]);
const messageChannels = vi.hoisted(() => [] as any[]);

const mockUseEventListener = vi.hoisted(() => vi.fn());
const mockSessionProcessKeypress = vi.hoisted(() => vi.fn());
const mockHandleMessageChannel = vi.hoisted(() => vi.fn());
const mockHandleWorkerMessage = vi.hoisted(() => vi.fn());
const mockFormatTimeOfDay = vi.hoisted(() => vi.fn(() => '12:00:00'));
const mockDurationRender = vi.hoisted(() => vi.fn());

// ----- Module mocks -----

vi.mock('@tanstack/react-router', () => ({
  useRouter: vi.fn(() => mockRouter),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: vi.fn(() => ({
    setQueryData: mockQuerySetData,
    invalidateQueries: mockQueryInvalidate,
  })),
  useMutation: vi.fn((config: any) => {
    mutationConfigs.push(config);
    const mutateAsync = vi.fn(async (payload: unknown) => {
      if (config.onSuccess) {
        await config.onSuccess([{ id: 'ok' }]);
      }
      return payload;
    });
    mutationFns.push(mutateAsync);
    return {
      mutateAsync,
      isPending: false,
    };
  }),
}));

vi.mock('@/workers/timing/session-recorder-worker.ts?worker', () => ({
  default: class {
    postMessage = vi.fn();
    terminate = vi.fn();
    onmessage = null;
    addEventListener = vi.fn();
    removeEventListener = vi.fn();

    constructor() {
      workerInstances.push(this);
    }
  },
}));

vi.mock('@/components/elements/behavior/event-listeners', () => ({
  useEventListener: mockUseEventListener,
}));

vi.mock('@/lib/session-keypress', () => ({
  SessionProcessKeypress: mockSessionProcessKeypress,
  handleMessageChannel: mockHandleMessageChannel,
  handleWorkerMessage: mockHandleWorkerMessage,
}));

vi.mock('@/lib/notifications', () => ({
  displayConditionalNotification: vi.fn(),
}));

vi.mock('@/lib/time', () => ({
  formatTimeOfDay: mockFormatTimeOfDay,
}));

vi.mock('@/queries/session/mutate-session-params', () => ({
  mutationSettingsParams: vi.fn(),
}));

vi.mock('@/queries/outcomes/mutate-session-outcomes', () => ({
  mutationSettingsOutcomes: vi.fn(),
}));

vi.mock('../ui-instructions', () => ({
  default: () => <div data-testid="session-instructions">Instructions</div>,
}));

vi.mock('../ui-key-listing', () => ({
  default: () => <div data-testid="key-listing">Key Listing</div>,
}));

vi.mock('../ui-counts-frequency', () => ({
  default: () => <div data-testid="frequency-tallies">Frequency</div>,
}));

vi.mock('../ui-counts-duration', () => ({
  default: () => {
    mockDurationRender();
    return <div data-testid="duration-tallies">Duration</div>;
  },
}));

vi.mock('../../subpanels/header-component', () => ({
  default: () => <div data-testid="header-component">Header</div>,
}));

import SessionRecorderInterface from '../session-recorder-interface';

const makeKeyset = (override: Record<string, unknown> = {}) =>
  ({
    id: 'ks1',
    Name: 'TestSet',
    FrequencyKeys: [{ KeyName: 'F', KeyDescription: 'Freq', KeyCode: 70 }],
    DurationKeys: [{ KeyName: 'D', KeyDescription: 'Dur', KeyCode: 68 }],
    DerivedKeys: [],
    SpecialDurationKeys: [{ KeyName: 'S', KeyDescription: 'Special', KeyCode: 83 }],
    ScorableDurationKeys: [{ KeyName: 'C', KeyDescription: 'Scored', KeyCode: 67 }],
    ...override,
  }) as any;

const makeSettings = () =>
  ({
    Condition: 'Baseline',
    Session: 1,
    TimerOption: 'End on Timer #1',
    Initials: 'JD',
    Role: 'Primary',
    DurationS: 600,
    KeySet: 'TestSet',
    Therapist: 'Dr. Smith',
  }) as any;

const makeAppSettings = (override: Record<string, unknown> = {}) =>
  ({
    RecorderPolling: 'normal',
    KeyDisplay: 'standard',
    DisplaySize: 'standard',
    TimerTwoDisplay: 'hide',
    TimerThreeDisplay: 'hide',
    NotificationSettings: 'ShowAll',
    EnableToolTip: true,
    ...override,
  }) as any;

const makeHandle = () => ({}) as FileSystemDirectoryHandle;

const buildProps = (override: Record<string, unknown> = {}) => ({
  Group: 'GroupA',
  Individual: 'ClientB',
  Evaluation: 'Eval1',
  Keyset: makeKeyset(),
  Settings: makeSettings(),
  Handle: makeHandle(),
  ApplicationSettings: makeAppSettings(),
  ...override,
});

const getRecorderChannelFromWorker = (worker: any) => {
  const setupCall = worker.postMessage.mock.calls.find((call: any[]) => call[0]?.type === 'SETUP_CHANNEL');
  const transferredPort = setupCall?.[1]?.[0];
  return messageChannels.find((channel: any) => channel.port2 === transferredPort);
};

describe('SessionRecorderInterface', () => {
  beforeEach(() => {
    workerInstances.length = 0;
    messageChannels.length = 0;
    mutationConfigs.length = 0;
    mutationFns.length = 0;

    mockQuerySetData.mockReset();
    mockQueryInvalidate.mockReset();
    mockRouter.invalidate.mockReset();
    mockRouter.history.go.mockReset();
    mockUseEventListener.mockReset();
    mockSessionProcessKeypress.mockReset();
    mockHandleMessageChannel.mockReset();
    mockHandleWorkerMessage.mockReset();
    mockFormatTimeOfDay.mockReset();
    mockFormatTimeOfDay.mockReturnValue('12:00:00');

    vi.stubGlobal(
      'MessageChannel',
      class {
        private dispatch = (data: unknown) => {
          setTimeout(() => {
            this.port1.onmessage?.({ data } as MessageEvent<any>);
          }, 0);
        };

        port1 = {
          onmessage: null as ((event: MessageEvent<any>) => void) | null,
          close: vi.fn(),
          start: vi.fn(),
        };
        port2 = {
          postMessage: vi.fn((data: unknown) => this.dispatch(data)),
          close: vi.fn(),
          start: vi.fn(),
        } as unknown as MessagePort;

        constructor() {
          messageChannels.push(this);
        }
      } as any,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders core interface sections and key history headers', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);

    await expect.element(page.getByTestId('header-component')).toBeInTheDocument();
    await expect.element(page.getByTestId('frequency-tallies')).toBeInTheDocument();
    await expect.element(page.getByTestId('duration-tallies')).toBeInTheDocument();
    await expect.element(page.getByTestId('session-instructions')).toBeInTheDocument();
    await expect.element(page.getByTestId('key-listing')).toBeInTheDocument();
    await expect.element(page.getByText('Session Measurements')).toBeInTheDocument();
    await expect.element(page.getByText('Key', { exact: true }).first()).toBeInTheDocument();
    await expect.element(page.getByText('Description')).toBeInTheDocument();
    await expect.element(page.getByText('Schedule')).toBeInTheDocument();
    await expect.element(page.getByText('Time')).toBeInTheDocument();
  });

  it('initializes worker, sets channel handlers, and posts setup/init messages', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);

    expect(workerInstances).toHaveLength(1);

    const worker = workerInstances[0];
    const channel = getRecorderChannelFromWorker(worker);
    expect(channel).toBeDefined();

    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    expect(worker.postMessage.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        type: 'SETUP_CHANNEL',
      }),
    );
    expect(worker.postMessage.mock.calls[1][0]).toEqual(
      expect.objectContaining({
        type: 'INIT',
        payload: expect.objectContaining({ uiPollingInterval: 'normal' }),
      }),
    );

    channel.port1.onmessage?.({ data: { type: 'TIMER_UPDATE' } } as MessageEvent<any>);
    expect(mockHandleMessageChannel).toHaveBeenCalled();

    worker.onmessage?.({ data: { type: 'SESSION_EVENT' } } as MessageEvent<any>);
    expect(mockHandleWorkerMessage).toHaveBeenCalled();
  });

  it('invokes SessionProcessKeypress through keydown event listener', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);

    expect(mockUseEventListener).toHaveBeenCalledWith('keydown', expect.any(Function));
    const keydownHandler = mockUseEventListener.mock.calls[0][1];
    const event = { key: 'a', preventDefault: vi.fn() } as any;

    keydownHandler(event);

    expect(mockSessionProcessKeypress).toHaveBeenCalledWith(
      event,
      expect.objectContaining({
        runningState: 'Not Started',
        workerRef: expect.any(Object),
        ApplicationSettings: expect.any(Object),
      }),
    );
  });

  it('processes worker message path, triggers mutations, and renders key history rows', async () => {
    mockHandleWorkerMessage.mockImplementation((_event: any, ctx: any) => {
      ctx.setRunningState('Started');
      ctx.setStartTime(new Date('2024-01-01T00:00:00.000Z'));
      ctx.setKeysPressed([
        {
          KeyType: 'Duration',
          KeyCode: 68,
          KeyName: 'D',
          KeyDescription: 'Dur',
          KeyScheduleRecording: 'Continuous',
          TimePressed: new Date('2024-01-01T00:00:01.000Z'),
          TimeIntoSession: 1.23,
        },
      ]);

      void ctx.mutateSessionOutcomes.mutateAsync({});
      void ctx.mutateSettings.mutateAsync({});
    });

    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    worker.onmessage?.({ data: { type: 'WORKER' } } as MessageEvent<any>);

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockQuerySetData).toHaveBeenCalledWith(['/', 'GroupA', 'ClientB', 'Eval1', 'outcomes'], [{ id: 'ok' }]);
    expect(mockQuerySetData).toHaveBeenCalledWith(['/', 'GroupA', 'ClientB', 'Eval1', 'settings'], [{ id: 'ok' }]);
    expect(mockRouter.invalidate).toHaveBeenCalled();

    const invalidateArg = mockRouter.invalidate.mock.calls[0][0];
    expect(invalidateArg.sync).toBe(false);
    expect(invalidateArg.filter({ routeId: '/session/$group/$individual/$evaluation/history/' })).toBe(true);
    expect(invalidateArg.filter({ routeId: '/session/$group/$individual/$evaluation/proportion' })).toBe(true);
    expect(invalidateArg.filter({ routeId: '/session/$group/$individual/$evaluation/rate' })).toBe(true);
    expect(invalidateArg.filter({ routeId: '/session/$group/$individual/$evaluation/reli' })).toBe(true);
    expect(invalidateArg.filter({ routeId: '/session/$group/$individual/$evaluation/view' })).toBe(true);
    expect(invalidateArg.filter({ routeId: '/other' })).toBe(false);

    await expect.element(page.getByRole('cell', { name: 'D', exact: true })).toBeInTheDocument();
    expect(mockFormatTimeOfDay).toHaveBeenCalled();
  });

  describe('live duration tallies', () => {
    const durationKeyPress = {
      KeyType: 'Duration',
      KeyCode: 68,
      KeyName: 'D',
      KeyDescription: 'Dur',
      KeyScheduleRecording: 'Continuous',
      TimePressed: new Date('2024-01-01T00:00:01.000Z'),
      TimeIntoSession: 1.23,
    };

    const sendTimerUpdate = (channel: any, total: number) => {
      mockHandleMessageChannel.mockImplementation((_event: any, ctx: any) => {
        ctx.pendingTimerUpdate.current = {
          total,
          first: total,
          second: 0,
          third: 0,
          active: total,
          activeTimer: 'Primary',
        };
        ctx.scheduleUIUpdate();
      });

      channel.port1.onmessage?.({ data: { type: 'HIGH_FREQ_UPDATE' } } as MessageEvent<any>);
    };

    it('re-renders the duration tallies on timer updates while a duration key is active', async () => {
      mockHandleWorkerMessage.mockImplementation((_event: any, ctx: any) => {
        ctx.setRunningState('Started');
        ctx.setKeysPressed([durationKeyPress]);
      });

      await render(<SessionRecorderInterface {...buildProps()} />);
      const worker = workerInstances[0];
      worker.onmessage?.({ data: { type: 'SYSTEM_EVENT' } } as MessageEvent<any>);
      await expect.element(page.getByTestId('duration-tallies')).toBeInTheDocument();

      const channel = getRecorderChannelFromWorker(worker);
      mockDurationRender.mockClear();

      sendTimerUpdate(channel, 1);
      await vi.waitFor(() => expect(mockDurationRender).toHaveBeenCalled());
      const rendersAfterFirstUpdate = mockDurationRender.mock.calls.length;

      sendTimerUpdate(channel, 2);
      await vi.waitFor(() => expect(mockDurationRender.mock.calls.length).toBeGreaterThan(rendersAfterFirstUpdate));
    });

    it('does not re-render the duration tallies on timer updates when no duration key is active', async () => {
      await render(<SessionRecorderInterface {...buildProps()} />);
      await expect.element(page.getByTestId('duration-tallies')).toBeInTheDocument();

      const channel = getRecorderChannelFromWorker(workerInstances[0]);
      mockDurationRender.mockClear();

      sendTimerUpdate(channel, 1);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockDurationRender).not.toHaveBeenCalled();
    });
  });

  it('returns early when scheduleUIUpdate is called while a frame is already pending', async () => {
    const raf = vi.fn(() => 99);
    vi.stubGlobal('requestAnimationFrame', raf as any);

    mockHandleMessageChannel.mockImplementation((_event: any, ctx: any) => {
      ctx.pendingTimerUpdate.current = {
        total: 1,
        first: 1,
        second: 0,
        third: 0,
        active: 1,
        activeTimer: 'Primary',
      };
      ctx.scheduleUIUpdate();
      ctx.scheduleUIUpdate();
    });

    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    const channel = getRecorderChannelFromWorker(worker);
    expect(channel).toBeDefined();

    channel.port1.onmessage?.({ data: { type: 'TIMER_UPDATE' } } as MessageEvent<any>);

    // First call schedules a frame, second call hits the early return path.
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('applies pending timer update on a single valid animation frame', async () => {
    const raf = vi.fn((cb: FrameRequestCallback) => {
      cb(20);
      return 1;
    });
    vi.stubGlobal('requestAnimationFrame', raf as any);

    mockHandleMessageChannel.mockImplementation((_event: any, ctx: any) => {
      ctx.pendingTimerUpdate.current = {
        total: 2,
        first: 1,
        second: 1,
        third: 0,
        active: 1,
        activeTimer: 'Primary',
      };
      ctx.scheduleUIUpdate();
    });

    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    const channel = getRecorderChannelFromWorker(worker);
    expect(channel).toBeDefined();

    channel.port1.onmessage?.({ data: { type: 'TIMER_UPDATE' } } as MessageEvent<any>);
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('handles animation frame with no pending timer update', async () => {
    const raf = vi.fn((cb: FrameRequestCallback) => {
      cb(20);
      return 1;
    });
    vi.stubGlobal('requestAnimationFrame', raf as any);

    mockHandleMessageChannel.mockImplementation((_event: any, ctx: any) => {
      // Intentionally do not set pendingTimerUpdate.current to cover the false branch.
      ctx.scheduleUIUpdate();
    });

    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    const channel = getRecorderChannelFromWorker(worker);
    expect(channel).toBeDefined();

    channel.port1.onmessage?.({ data: { type: 'TIMER_UPDATE' } } as MessageEvent<any>);
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it('cleans up worker, channel, animation frame, and wake lock on unmount', async () => {
    const wakeRelease = vi.fn().mockResolvedValue(undefined);
    const cancelAnimationFrameMock = vi.fn();

    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 42) as any);
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock as any);

    mockHandleMessageChannel.mockImplementation((_event: any, ctx: any) => {
      ctx.pendingTimerUpdate.current = {
        total: 1,
        first: 1,
        second: 0,
        third: 0,
        active: 1,
        activeTimer: 'Primary',
      };
      ctx.scheduleUIUpdate();
    });

    mockHandleWorkerMessage.mockImplementation((_event: any, ctx: any) => {
      ctx.wakelockRef.current = {
        release: wakeRelease,
      };
    });

    const view = await render(<SessionRecorderInterface {...buildProps()} />);

    const worker = workerInstances[workerInstances.length - 1];
    const channel = getRecorderChannelFromWorker(worker);
    expect(channel).toBeDefined();

    channel.port1.onmessage?.({ data: { type: 'TIMER_UPDATE' } } as MessageEvent<any>);
    worker.onmessage?.({ data: { type: 'SET_WAKE' } } as MessageEvent<any>);

    view.unmount();

    expect(cancelAnimationFrameMock).toHaveBeenCalledWith(42);
    expect(channel.port1.close).toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalled();
    expect(wakeRelease).toHaveBeenCalled();
  });

  it('keeps the worker and hands the latest props to worker message handlers after a rerender', async () => {
    const base = buildProps();
    const view = await render(<SessionRecorderInterface {...base} />);
    const worker = workerInstances[0];

    const newAppSettings = makeAppSettings();
    const newHandle = makeHandle();
    await view.rerender(
      <SessionRecorderInterface {...base} Group="GroupB" Handle={newHandle} ApplicationSettings={newAppSettings} />,
    );

    expect(workerInstances).toHaveLength(1);
    expect(worker.terminate).not.toHaveBeenCalled();

    worker.onmessage?.({ data: { type: 'SYSTEM_EVENT' } } as MessageEvent<any>);

    const ctx = mockHandleWorkerMessage.mock.calls.at(-1)?.[1];
    expect(ctx.Group).toBe('GroupB');
    expect(ctx.Handle).toBe(newHandle);
    expect(ctx.ApplicationSettings).toBe(newAppSettings);
  });

  it('saves the frozen snapshot and ignores the later worker stop result', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    const { requestConclusion } = mockSessionProcessKeypress.mock.calls.at(-1)[1];
    requestConclusion(12345);

    await expect.element(page.getByRole('dialog')).toBeVisible();
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp: 12345 } });
    await page.getByRole('button', { name: 'Save Results', exact: true }).click();

    const snapshot = { reason: 'Cancelled', timers: { total: 5 }, endTime: '2024-01-01T00:00:05.000Z' };
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT', payload: snapshot } });
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } });
    expect(mockHandleWorkerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ data: { type: 'SESSION_ENDED', payload: snapshot } }),
      expect.anything(),
    );
  });

  it('resumes without ending the worker and keeps automatic completion when it already occurred', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    const { requestConclusion } = mockSessionProcessKeypress.mock.calls.at(-1)[1];
    requestConclusion(100);
    const completed = { reason: 'Completed', timers: { total: 10 } };
    worker.onmessage?.({ data: { type: 'SESSION_ENDED', payload: completed } });
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT', payload: { reason: 'Cancelled' } } });
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await vi.waitFor(() => expect(mockHandleWorkerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ data: { type: 'SESSION_ENDED', payload: completed } }),
      expect.anything(),
    ));
    expect(worker.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'STOP_SESSION' }));
  });

  it('acknowledges the automatic-end barrier while the conclusion dialog is open', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    mockSessionProcessKeypress.mock.calls.at(-1)[1].requestConclusion(100);
    worker.onmessage?.({ data: { type: 'AUTO_END_PENDING' } });
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'CONFIRM_AUTO_END' });
    await expect.element(page.getByRole('dialog')).toBeVisible();
  });

  it('discards explicitly without saving', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    mockSessionProcessKeypress.mock.calls.at(-1)[1].requestConclusion(100);
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT', payload: { reason: 'Cancelled' } } });
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await vi.waitFor(() => expect(mockRouter.history.go).toHaveBeenCalledWith(-1));
    expect(mockHandleWorkerMessage).not.toHaveBeenCalled();
  });

  it('closing the prompt resumes and does not permit duplicate snapshot requests', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    const { requestConclusion, conclusionPendingRef } = mockSessionProcessKeypress.mock.calls.at(-1)[1];
    requestConclusion(100);
    requestConclusion(101);
    expect(worker.postMessage.mock.calls.filter(([message]: any[]) => message.type === 'REQUEST_END_SNAPSHOT'))
      .toHaveLength(1);
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT', payload: { reason: 'Cancelled' } } });
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await vi.waitFor(() => expect(conclusionPendingRef.current).toBe(false));
    expect(worker.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'STOP_SESSION' }));
    expect(mockRouter.history.go).not.toHaveBeenCalled();
  });

  it('allows explicit discard if the worker fails before sending its snapshot', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    mockSessionProcessKeypress.mock.calls.at(-1)[1].requestConclusion(100);
    await page.getByRole('button', { name: 'Save Results', exact: true }).click();
    worker.onerror?.(new ErrorEvent('error'));
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Save Results' })).toBeDisabled();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await vi.waitFor(() => expect(mockRouter.history.go).toHaveBeenCalledWith(-1));
  });

  it('lets the user resume if the snapshot is unavailable', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    const { requestConclusion, conclusionPendingRef } = mockSessionProcessKeypress.mock.calls.at(-1)[1];
    requestConclusion(100);
    await expect.element(page.getByRole('dialog')).toBeVisible();
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT_ERROR' } });
    await expect.element(page.getByRole('button', { name: 'Save Results' })).toBeDisabled();
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await vi.waitFor(() => expect(conclusionPendingRef.current).toBe(false));
    expect(worker.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'STOP_SESSION' }));
  });

  it('uses the completed result when Escape follows the automatic endpoint', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    mockSessionProcessKeypress.mock.calls.at(-1)[1].requestConclusion(100);
    const completed = { reason: 'Completed', timers: { total: 10 } };
    worker.onmessage?.({ data: { type: 'SESSION_ENDED', payload: completed } });
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT_ERROR' } });
    await page.getByRole('button', { name: 'Save Results', exact: true }).click();
    await vi.waitFor(() => expect(mockHandleWorkerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ data: { type: 'SESSION_ENDED', payload: completed } }),
      expect.anything(),
    ));
  });

  it('offers the completed result if automatic completion follows a snapshot error', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    mockSessionProcessKeypress.mock.calls.at(-1)[1].requestConclusion(100);
    await expect.element(page.getByRole('dialog')).toBeVisible();
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT_ERROR' } });
    await expect.element(page.getByRole('button', { name: 'Save Results' })).toBeDisabled();
    const completed = { reason: 'Completed', timers: { total: 10 } };
    worker.onmessage?.({ data: { type: 'SESSION_ENDED', payload: completed } });
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(mockHandleWorkerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ data: { type: 'SESSION_ENDED', payload: completed } }),
      expect.anything(),
    ));
  });

  it('requires completion confirmation for the fallback result in always mode', async () => {
    await render(<SessionRecorderInterface {...buildProps({ ApplicationSettings: makeAppSettings({ SessionCommentMode: 'always' }) })} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    mockSessionProcessKeypress.mock.calls.at(-1)[1].requestConclusion(100);
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Fallback note');
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT_ERROR' } });
    const completed = { reason: 'Completed', timers: { total: 10 } };
    worker.onmessage?.({ data: { type: 'SESSION_ENDED', payload: completed } });
    await page.getByRole('button', { name: 'Save Results' }).click();
    await expect.element(page.getByRole('dialog', { name: 'Session Completed' })).toBeVisible();
    expect(mockHandleWorkerMessage).not.toHaveBeenCalled();
    await expect.element(page.getByRole('textbox', { name: 'Comment (optional)' })).toHaveValue('Fallback note');
    await page.getByRole('button', { name: 'Save Results' }).click();
    expect(mockHandleWorkerMessage).toHaveBeenCalledOnce();
    expect(mockHandleWorkerMessage).toHaveBeenCalledWith(
      expect.objectContaining({ data: { type: 'SESSION_ENDED', payload: completed } }),
      expect.objectContaining({ comments: 'Fallback note' }),
    );
  });

  it('resumes when the overlay is clicked', async () => {
    await render(<SessionRecorderInterface {...buildProps()} />);
    const worker = workerInstances[0];
    mockUseEventListener.mock.calls.at(-1)[1]({ key: 'Escape' });
    const { requestConclusion, conclusionPendingRef } = mockSessionProcessKeypress.mock.calls.at(-1)[1];
    requestConclusion(100);
    worker.onmessage?.({ data: { type: 'SESSION_END_SNAPSHOT', payload: { reason: 'Cancelled' } } });
    await expect.element(page.getByRole('dialog')).toBeVisible();
    const overlay = document.querySelector<HTMLElement>('[data-state="open"].fixed.inset-0');
    expect(overlay).not.toBeNull();
    Object.assign(overlay!.style, { position: 'fixed', inset: '0' });
    await page.elementLocator(overlay!).click({ position: { x: 5, y: 5 } });
    await vi.waitFor(() => expect(conclusionPendingRef.current).toBe(false));
    expect(worker.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'STOP_SESSION' }));
  });
});
