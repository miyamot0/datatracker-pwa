import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WorkerMessage } from '../timing/types/session-recorder-worker-messaging';

const { mockCores, MockSessionRecorderCore } = vi.hoisted(() => {
  const mockCores: any[] = [];
  class MockSessionRecorderCore {
    constructor() {
      mockCores.push(this);
    }
    init = vi.fn();
    startSession = vi.fn(() => ({
      systemEvents: [{ KeyName: 'Start', KeyType: 'System' }],
      startTime: 1000,
    }));
    getState = vi.fn(() => ({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: false }));
    getUiUpdateInterval = vi.fn(() => 50);
    updateTimers = vi.fn(() => ({
      shouldEnd: false,
      timerUpdate: { total: 1, first: 1, second: 0, third: 0, active: 1, activeTimer: 'Primary' },
    }));
    switchTimer = vi.fn(() => [{ KeyName: 'Switch', KeyType: 'System' }]);
    switchToSpecialKey = vi.fn(() => [{ KeyName: 'SpecialSwitch', KeyType: 'System' }]);
    processKey = vi.fn(() => ({ key: { KeyName: 'A' }, totalKeys: 1 }));
    deleteLastKey = vi.fn(() => ({ deletedKey: { KeyName: 'A' }, totalKeys: 0 }));
    takeReplayedAutomaticEnd = vi.fn(() => false);
    snapshotSession = vi.fn((timestamp: number) => ({
      reason: 'Cancelled',
      endTime: new Date(timestamp).toJSON(),
      keysPressed: [],
      systemKeysPressed: [],
      timers: { total: 0, first: 0, second: 0, third: 0 },
      specialKeyTimers: {},
      startTime: null,
    }));
    endSession = vi.fn(() => ({ reason: 'Completed', keysPressed: [], timers: {} }));
    completeAutomatically = vi.fn((atOrBefore?: number) =>
      atOrBefore === undefined ? { reason: 'Completed', keysPressed: [] } : null,
    );

    static getTimerConstants = vi.fn(() => ({ TIME_DELTA: 10, TIME_UNIT: 1000, INCREMENT: 0.01 }));
  }
  return { mockCores, MockSessionRecorderCore };
});

vi.mock('../../lib/recorder-core', () => ({
  SessionRecorderCore: MockSessionRecorderCore,
  getHighResTime: vi.fn(() => 42),
}));

const { mockPostMessage, mockSelf } = vi.hoisted(() => {
  const mockPostMessage = vi.fn();
  const mockSelf = {
    postMessage: mockPostMessage,
    onmessage: null as ((event: MessageEvent<any>) => void) | null,
  };
  Object.defineProperty(globalThis, 'self', {
    value: mockSelf,
    writable: true,
    configurable: true,
  });
  return { mockPostMessage, mockSelf };
});

// Each test re-imports the worker so its module-level state (timer, throttle counter, core) starts fresh
async function loadWorker() {
  vi.resetModules();
  mockCores.length = 0;
  mockPostMessage.mockClear();
  mockSelf.onmessage = null;
  await import('../timing/session-recorder-worker');
  const core = mockCores[0];
  const send = (message: WorkerMessage | undefined) =>
    mockSelf.onmessage!(new MessageEvent('message', { data: message }));
  return { core, send };
}

const settings = { DurationS: 10, TimerOption: 'End on Primary Timer' } as any;
const keyset = { FrequencyKeys: [], DurationKeys: [] } as any;
const initMessage: WorkerMessage = {
  type: 'INIT',
  payload: { settings, keyset, uiPollingInterval: 'normal' },
} as any;

const port = () => ({ postMessage: vi.fn() }) as unknown as MessagePort;

describe('session-recorder-worker paths', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  describe('timer loop', () => {
    it('waits for the main-thread barrier before finalizing automatic completion', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      core.updateTimers.mockReturnValueOnce({ shouldEnd: true, timerUpdate: null });
      send(initMessage);
      send({ type: 'START_SESSION' });

      vi.advanceTimersByTime(10);

      expect(mockPostMessage).toHaveBeenLastCalledWith({ type: 'AUTO_END_PENDING' });
      expect(core.completeAutomatically).not.toHaveBeenCalled();
      send({ type: 'CONFIRM_AUTO_END' });
      expect(core.completeAutomatically).toHaveBeenCalledOnce();
      expect(mockPostMessage).toHaveBeenLastCalledWith({
        type: 'SESSION_ENDED',
        payload: { reason: 'Completed', keysPressed: [] },
      });

      const ticksAfterEnd = core.updateTimers.mock.calls.length;
      vi.advanceTimersByTime(100);
      expect(core.updateTimers.mock.calls.length).toBe(ticksAfterEnd);
    });

    it('keeps recording if an earlier queued switch invalidates the automatic endpoint', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      core.updateTimers.mockReturnValueOnce({ shouldEnd: true, timerUpdate: null });
      core.completeAutomatically.mockReturnValueOnce(null);
      send(initMessage);
      send({ type: 'START_SESSION' });
      vi.advanceTimersByTime(10);
      send({ type: 'SWITCH_TIMER', payload: { timer: 'Secondary', timestamp: 100 } });
      send({ type: 'CONFIRM_AUTO_END' });
      expect(core.switchTimer).toHaveBeenCalledWith('Secondary', 100);
      expect(core.completeAutomatically).toHaveBeenCalledOnce();
      expect(mockPostMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SESSION_ENDED' }));
      vi.advanceTimersByTime(10);
      expect(core.updateTimers).toHaveBeenCalledTimes(2);
    });

    it('opens the completion barrier when replay reveals an earlier endpoint', async () => {
      const { core, send } = await loadWorker();
      core.takeReplayedAutomaticEnd.mockReturnValueOnce(true);
      send(initMessage);
      send({ type: 'START_SESSION' });
      send({ type: 'SWITCH_TIMER', payload: { timer: 'Secondary', timestamp: 100 } });
      expect(mockPostMessage).toHaveBeenLastCalledWith({ type: 'AUTO_END_PENDING' });
    });

    it('does not post TIMER_UPDATE when the core returns no timerUpdate on a throttle boundary', async () => {
      const { core, send } = await loadWorker();
      core.updateTimers.mockReturnValue({ shouldEnd: false, timerUpdate: null });
      send(initMessage);
      send({ type: 'START_SESSION' });

      vi.advanceTimersByTime(100);

      expect(core.updateTimers).toHaveBeenCalled();
      expect(mockPostMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'TIMER_UPDATE' }));
    });

    it('throttles TIMER_UPDATE to the UI interval (every 50ms at a 10ms tick)', async () => {
      const { send } = await loadWorker();
      send(initMessage);
      send({ type: 'START_SESSION' });
      mockPostMessage.mockClear();

      vi.advanceTimersByTime(40);
      expect(mockPostMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'TIMER_UPDATE' }));

      vi.advanceTimersByTime(10);
      expect(mockPostMessage).toHaveBeenCalledTimes(1);
      expect(mockPostMessage).toHaveBeenCalledWith({
        type: 'TIMER_UPDATE',
        payload: expect.objectContaining({ activeTimer: 'Primary' }),
        timestamp: 42,
      });
    });

    it('sends high-frequency updates over the MessageChannel port when one is set up', async () => {
      const { send } = await loadWorker();
      const channel = port();
      send({ type: 'SETUP_CHANNEL', ports: [channel] } as any);
      send(initMessage);
      send({ type: 'START_SESSION' });
      mockPostMessage.mockClear();

      vi.advanceTimersByTime(50);

      expect(channel.postMessage).toHaveBeenCalledWith({
        type: 'HIGH_FREQ_UPDATE',
        payload: expect.objectContaining({ activeTimer: 'Primary' }),
        timestamp: 42,
      });
      expect(mockPostMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'TIMER_UPDATE' }));
    });

    it('does not start a second timer when startSession is called twice', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'START_SESSION' });
      send({ type: 'START_SESSION' });

      vi.advanceTimersByTime(10);

      expect(core.startSession).toHaveBeenCalledTimes(2);
      expect(core.updateTimers).toHaveBeenCalledTimes(1);
    });
  });

  describe('startSession', () => {
    it('posts nothing and starts no timer when the core returns no result', async () => {
      const { core, send } = await loadWorker();
      core.startSession.mockReturnValueOnce(null as any);
      send(initMessage);
      send({ type: 'START_SESSION' });

      vi.advanceTimersByTime(100);

      expect(mockPostMessage).not.toHaveBeenCalled();
      expect(core.updateTimers).not.toHaveBeenCalled();
    });

    it('posts the start SYSTEM_EVENT with the active timer and isRunning', async () => {
      const { send } = await loadWorker();
      send(initMessage);
      send({ type: 'START_SESSION' });

      expect(mockPostMessage).toHaveBeenCalledWith({
        type: 'SYSTEM_EVENT',
        payload: {
          events: [{ KeyName: 'Start', KeyType: 'System' }],
          activeTimer: 'Primary',
          activeSpecialKey: null,
          isRunning: true,
        },
        timestamp: 1000,
      });
    });
  });

  describe('stopSession', () => {
    it('does nothing when the core reports the session is not running', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } } as any);

      expect(core.endSession).not.toHaveBeenCalled();
      expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('ends a running session that never started a timer, without clearing an interval', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      send(initMessage);
      send({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } } as any);

      expect(core.endSession).toHaveBeenCalledWith('Cancelled');
      expect(mockPostMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'SESSION_ENDED' }));
    });

    it('clears the running timer when stopped mid-session', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      send(initMessage);
      send({ type: 'START_SESSION' });
      send({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } } as any);

      const ticksAtStop = core.updateTimers.mock.calls.length;
      vi.advanceTimersByTime(100);
      expect(core.updateTimers.mock.calls.length).toBe(ticksAtStop);
    });
  });

  describe('end snapshots', () => {
    it('preserves a snapshot before a pending automatic endpoint', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      core.updateTimers.mockReturnValueOnce({ shouldEnd: true, timerUpdate: null });
      send(initMessage);
      send({ type: 'START_SESSION' });
      vi.advanceTimersByTime(10);
      const timestamp = Date.now() - 5;
      send({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp } });
      expect(mockPostMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'SESSION_END_SNAPSHOT' }));
      send({ type: 'CONFIRM_AUTO_END' });
      expect(mockPostMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'SESSION_ENDED' }));
    });

    it('completes before rejecting a snapshot requested after the pending endpoint', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      core.updateTimers.mockReturnValueOnce({ shouldEnd: true, timerUpdate: null });
      core.completeAutomatically.mockReturnValueOnce({ reason: 'Completed', keysPressed: [] });
      core.snapshotSession.mockReturnValueOnce(null);
      send(initMessage);
      send({ type: 'START_SESSION' });
      vi.advanceTimersByTime(10);
      send({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp: Date.now() } });
      expect(mockPostMessage.mock.calls.slice(-2).map(([message]) => message.type)).toEqual([
        'SESSION_ENDED',
        'SESSION_END_SNAPSHOT_ERROR',
      ]);
    });

    it('replies to repeated snapshot requests without ending or stopping the active session', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      send(initMessage);
      send({ type: 'START_SESSION' });
      const timestamp = Date.now();

      send({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp } });
      send({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp } });

      expect(core.snapshotSession).toHaveBeenCalledTimes(2);
      expect(core.snapshotSession).toHaveBeenCalledWith(timestamp);
      expect(mockPostMessage.mock.calls.map(([message]) => message.type)).toEqual([
        'SYSTEM_EVENT',
        'SESSION_END_SNAPSHOT',
        'SESSION_END_SNAPSHOT',
      ]);
      expect(core.endSession).not.toHaveBeenCalled();

      vi.advanceTimersByTime(10);
      expect(core.updateTimers).toHaveBeenCalledTimes(1);
    });

    it('answers a delayed request after the automatic completion response', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      core.updateTimers.mockReturnValueOnce({ shouldEnd: true, timerUpdate: null });
      send(initMessage);
      send({ type: 'START_SESSION' });
      const timestamp = Date.now();

      vi.advanceTimersByTime(10);
      send({ type: 'CONFIRM_AUTO_END' });
      send({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp } });

      expect(mockPostMessage.mock.calls.map(([message]) => message.type)).toEqual([
        'SYSTEM_EVENT',
        'AUTO_END_PENDING',
        'SESSION_ENDED',
        'SESSION_END_SNAPSHOT',
      ]);
      expect(core.snapshotSession).toHaveBeenCalledWith(timestamp);
    });

    it('sends a typed error instead of silently dropping an unavailable snapshot', async () => {
      const { core, send } = await loadWorker();
      core.snapshotSession.mockReturnValueOnce(null);
      send(initMessage);
      const timestamp = Date.now();

      send({ type: 'REQUEST_END_SNAPSHOT', payload: { timestamp } });

      expect(mockPostMessage).toHaveBeenCalledWith({
        type: 'SESSION_END_SNAPSHOT_ERROR',
        payload: {
          errorCode: 'SNAPSHOT_UNAVAILABLE',
          errorMessage: 'The requested snapshot is outside the available session history.',
        },
        timestamp,
      });
    });
  });

  describe('core returns no result', () => {
    it('posts nothing for a timer switch the core rejects', async () => {
      const { core, send } = await loadWorker();
      core.switchTimer.mockReturnValueOnce(null as any);
      send(initMessage);
      send({ type: 'SWITCH_TIMER', payload: { timer: 'Secondary' } } as any);

      expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('posts nothing for a special-key switch the core rejects', async () => {
      const { core, send } = await loadWorker();
      core.switchToSpecialKey.mockReturnValueOnce(null as any);
      send(initMessage);
      send({ type: 'SWITCH_SPECIAL_KEY', payload: { specialKeyName: 'X' } } as any);

      expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('posts nothing for a key the core rejects', async () => {
      const { core, send } = await loadWorker();
      core.processKey.mockReturnValueOnce(null as any);
      send(initMessage);
      send({ type: 'PROCESS_KEY', payload: { keyName: 'Z', keyCode: 90 } } as any);

      expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('posts nothing when there is no key to delete', async () => {
      const { core, send } = await loadWorker();
      core.deleteLastKey.mockReturnValueOnce(null as any);
      send(initMessage);
      send({ type: 'DELETE_LAST_KEY' });

      expect(mockPostMessage).not.toHaveBeenCalled();
    });
  });

  describe('message routing', () => {
    it('ignores a SETUP_CHANNEL message without a first port', async () => {
      const { send } = await loadWorker();
      send(initMessage);
      send({ type: 'SETUP_CHANNEL', ports: [] } as any);
      send({ type: 'START_SESSION' });
      mockPostMessage.mockClear();

      vi.advanceTimersByTime(50);

      expect(mockPostMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'TIMER_UPDATE' }));
    });

    it('ignores INIT when the keyset is missing', async () => {
      const { core, send } = await loadWorker();
      send({ type: 'INIT', payload: { settings, uiPollingInterval: 'normal' } } as any);

      expect(core.init).not.toHaveBeenCalled();
    });

    it('forwards a valid INIT to the core', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);

      expect(core.init).toHaveBeenCalledWith(settings, keyset, 'normal');
    });

    it('ignores STOP_SESSION without a reason', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      send(initMessage);
      send({ type: 'STOP_SESSION' } as any);

      expect(core.endSession).not.toHaveBeenCalled();
    });

    it('ignores STOP_SESSION with no payload at all', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      send({ type: 'STOP_SESSION' } as any);

      expect(core.endSession).not.toHaveBeenCalled();
    });

    it('ignores INIT with no payload at all', async () => {
      const { core, send } = await loadWorker();
      send({ type: 'INIT' } as any);

      expect(core.init).not.toHaveBeenCalled();
    });

    it('ignores INIT when the UI polling interval is missing', async () => {
      const { core, send } = await loadWorker();
      send({ type: 'INIT', payload: { settings, keyset } } as any);

      expect(core.init).not.toHaveBeenCalled();
    });

    it('stops a running session that never started a timer interval', async () => {
      const { core, send } = await loadWorker();
      core.getState.mockReturnValue({ activeTimer: 'Primary', activeSpecialKey: null, isRunning: true });
      send({ type: 'STOP_SESSION', payload: { reason: 'Cancelled' } } as any);

      expect(core.endSession).toHaveBeenCalled();
    });

    it('ignores SWITCH_TIMER without a timer', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'SWITCH_TIMER', payload: {} } as any);

      expect(core.switchTimer).not.toHaveBeenCalled();
    });

    it('forwards SWITCH_TIMER and posts the resulting SYSTEM_EVENT', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'SWITCH_TIMER', payload: { timer: 'Tertiary' } } as any);

      expect(core.switchTimer).toHaveBeenCalledWith('Tertiary', undefined);
      expect(mockPostMessage).toHaveBeenCalledWith({
        type: 'SYSTEM_EVENT',
        payload: {
          events: [{ KeyName: 'Switch', KeyType: 'System' }],
          activeTimer: 'Primary',
          activeSpecialKey: null,
        },
      });
    });

    it('ignores SWITCH_SPECIAL_KEY without a key name', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'SWITCH_SPECIAL_KEY', payload: {} } as any);

      expect(core.switchToSpecialKey).not.toHaveBeenCalled();
    });

    it('forwards SWITCH_SPECIAL_KEY and posts the resulting SYSTEM_EVENT', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'SWITCH_SPECIAL_KEY', payload: { specialKeyName: 'Y' } } as any);

      expect(core.switchToSpecialKey).toHaveBeenCalledWith('Y', undefined);
      expect(mockPostMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'SYSTEM_EVENT' }));
    });

    it('ignores PROCESS_KEY unless both keyName and keyCode are present', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'PROCESS_KEY', payload: { keyName: 'A' } } as any);
      send({ type: 'PROCESS_KEY', payload: { keyCode: 65 } } as any);

      expect(core.processKey).not.toHaveBeenCalled();
    });

    it('forwards PROCESS_KEY when both fields are present, including a zero key code', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'PROCESS_KEY', payload: { keyName: 'A', keyCode: 0 } } as any);

      expect(core.processKey).toHaveBeenCalledWith('A', 0, undefined);
      expect(mockPostMessage).toHaveBeenCalledWith({
        type: 'KEY_PROCESSED',
        payload: { key: { KeyName: 'A' }, totalKeys: 1 },
      });
    });

    it('forwards DELETE_LAST_KEY and posts KEY_DELETED', async () => {
      const { core, send } = await loadWorker();
      send(initMessage);
      send({ type: 'DELETE_LAST_KEY' });

      expect(core.deleteLastKey).toHaveBeenCalled();
      expect(mockPostMessage).toHaveBeenCalledWith({
        type: 'KEY_DELETED',
        payload: { deletedKey: { KeyName: 'A' }, totalKeys: 0 },
      });
    });

    it('ignores an unrecognised message type', async () => {
      const { core, send } = await loadWorker();
      send({ type: 'UNKNOWN_TYPE' } as any);

      expect(core.init).not.toHaveBeenCalled();
      expect(mockPostMessage).not.toHaveBeenCalled();
    });

    it('ignores a message with no data payload', async () => {
      const { core, send } = await loadWorker();
      send(undefined);

      expect(core.init).not.toHaveBeenCalled();
      expect(mockPostMessage).not.toHaveBeenCalled();
    });
  });
});
