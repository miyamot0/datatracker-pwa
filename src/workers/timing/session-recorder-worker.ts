import { KeySet } from '@/types/keyset/core';
import { SavedSettings } from '@/lib/dtos/session-settings';
import { SessionRecorderPolling } from '@/types/settings/performance-settings';
import { WorkerMessage, WorkerResponse } from './types/session-recorder-worker-messaging';
import { SessionRecorderCore, getHighResTime } from '../../lib/recorder-core';

let uiUpdateCounter = 0;

/**
 * Worker wrapper around SessionRecorderCore for web worker communication
 */
class SessionRecorderWorker {
  private core: SessionRecorderCore;
  private timerInterval: NodeJS.Timeout | null = null;
  private messageChannel: MessagePort | null = null;
  private autoEndPending = false;

  constructor() {
    this.core = new SessionRecorderCore();
  }

  /**
   * Sets up MessageChannel for high-frequency communication
   */
  setupChannel(port: MessagePort) {
    this.messageChannel = port;
  }

  /**
   * Initializes the session recorder worker with the provided settings and keyset
   */
  init(settings: SavedSettings, keyset: KeySet, uiPollingInterval: SessionRecorderPolling) {
    this.core.init(settings, keyset, uiPollingInterval);
  }

  /**
   * Starts the session recording
   */
  startSession() {
    const result = this.core.startSession();
    if (!result) return;

    const { systemEvents, startTime } = result;

    uiUpdateCounter = 0;
    this.autoEndPending = false;

    this.postMessage({
      type: 'SYSTEM_EVENT',
      payload: {
        events: systemEvents,
        activeTimer: this.core.getState().activeTimer,
        activeSpecialKey: this.core.getState().activeSpecialKey,
        isRunning: true,
      },
      timestamp: startTime,
    });

    this.startTimer();
  }

  /**
   * Start the timer for the session with optimized update frequency
   */
  private startTimer() {
    if (this.timerInterval) return;

    const { TIME_DELTA } = SessionRecorderCore.getTimerConstants();
    const UI_UPDATE_INTERVAL = this.core.getUiUpdateInterval();

    this.timerInterval = setInterval(() => {
      const { shouldEnd, timerUpdate } = this.core.updateTimers();

      if (shouldEnd && !this.autoEndPending) {
        this.autoEndPending = true;
        this.postMessage({ type: 'AUTO_END_PENDING' });
      }
      if (this.autoEndPending) return;

      // Throttled UI updates - only send UI updates every UI_UPDATE_INTERVAL
      uiUpdateCounter += TIME_DELTA;
      if (uiUpdateCounter >= UI_UPDATE_INTERVAL && timerUpdate) {
        uiUpdateCounter = 0;

        // Send via MessageChannel if available for better performance
        if (this.messageChannel) {
          this.messageChannel.postMessage({
            type: 'HIGH_FREQ_UPDATE',
            payload: timerUpdate,
            timestamp: getHighResTime(),
          });
        } else {
          // Fallback to regular postMessage
          this.postMessage({
            type: 'TIMER_UPDATE',
            payload: timerUpdate,
            timestamp: getHighResTime(),
          });
        }
      }
    }, TIME_DELTA);
  }

  /**
   * Switches the active timer to the specified timer
   */
  switchTimer(timer: 'Primary' | 'Secondary' | 'Tertiary', timestamp?: number) {
    const systemEvents = this.core.switchTimer(timer, timestamp);
    if (!systemEvents) {
      this.checkReplayedAutomaticEnd();
      return;
    }

    this.postMessage({
      type: 'SYSTEM_EVENT',
      payload: {
        events: systemEvents,
        activeTimer: this.core.getState().activeTimer,
        activeSpecialKey: this.core.getState().activeSpecialKey,
      },
    });
    this.checkReplayedAutomaticEnd();
  }

  /**
   * Switches to a special duration key timer
   */
  switchToSpecialKey(keyName: string, timestamp?: number) {
    const systemEvents = this.core.switchToSpecialKey(keyName, timestamp);
    if (!systemEvents) {
      this.checkReplayedAutomaticEnd();
      return;
    }

    this.postMessage({
      type: 'SYSTEM_EVENT',
      payload: {
        events: systemEvents,
        activeTimer: this.core.getState().activeTimer,
        activeSpecialKey: this.core.getState().activeSpecialKey,
      },
    });
    this.checkReplayedAutomaticEnd();
  }

  /**
   * Processes a key event
   */
  processKey(keyName: string, keyCode: number, timestamp?: number) {
    const result = this.core.processKey(keyName, keyCode, timestamp);
    if (!result) {
      this.checkReplayedAutomaticEnd();
      return;
    }

    this.postMessage({
      type: 'KEY_PROCESSED',
      payload: result,
    });
    this.checkReplayedAutomaticEnd();
  }

  /**
   * Deletes the last recorded key event
   */
  deleteLastKey(timestamp?: number) {
    const result = this.core.deleteLastKey(timestamp);
    if (!result) {
      this.checkReplayedAutomaticEnd();
      return;
    }

    this.postMessage({
      type: 'KEY_DELETED',
      payload: result,
    });
    this.checkReplayedAutomaticEnd();
  }

  /** Opens the acknowledgement barrier if replay uncovered an automatic endpoint. */
  private checkReplayedAutomaticEnd() {
    if (this.core.takeReplayedAutomaticEnd() && !this.autoEndPending) {
      this.autoEndPending = true;
      this.postMessage({ type: 'AUTO_END_PENDING' });
    }
  }

  /**
   * Stops the session recording
   */
  stopSession(reason: 'Completed' | 'Cancelled') {
    this.endSession(reason);
  }

  /**
   * Rechecks and finalizes a pending automatic endpoint after queued inputs.
   * @param atOrBefore - Optional latest eligible endpoint, in epoch milliseconds.
   */
  confirmAutoEnd(atOrBefore?: number) {
    if (!this.autoEndPending) return;
    const result = this.core.completeAutomatically(atOrBefore);
    if (!result) {
      if (atOrBefore === undefined) this.autoEndPending = false;
      return;
    }
    this.autoEndPending = false;
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    this.postMessage({ type: 'SESSION_ENDED', payload: result });
  }

  /**
   * Returns a non-destructive Escape-time snapshot, or an explicit error.
   * Finalizes a pending automatic endpoint first if it is at or before the request.
   * @param timestamp - Escape time as milliseconds since the Unix epoch.
   */
  requestEndSnapshot(timestamp: number) {
    if (this.autoEndPending) this.confirmAutoEnd(timestamp);
    const snapshot = this.core.snapshotSession(timestamp);
    if (!snapshot) {
      this.postMessage({
        type: 'SESSION_END_SNAPSHOT_ERROR',
        payload: {
          errorCode: 'SNAPSHOT_UNAVAILABLE',
          errorMessage: 'The requested snapshot is outside the available session history.',
        },
        timestamp,
      });
      return;
    }

    this.postMessage({
      type: 'SESSION_END_SNAPSHOT',
      payload: snapshot,
      timestamp,
    });
  }

  /**
   * Ends the session recording
   */
  private endSession(reason: 'Completed' | 'Cancelled') {
    const state = this.core.getState();
    if (!state.isRunning) return;

    // Clear the timer interval
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }

    const result = this.core.endSession(reason);

    this.postMessage({
      type: 'SESSION_ENDED',
      payload: result,
    });
  }

  /**
   * Utility method to post messages back to the main thread
   */
  private postMessage(message: WorkerResponse) {
    self.postMessage(message);
  }
}

const worker = new SessionRecorderWorker();

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  if (!event.data) return;
  const { type, payload, ports } = event.data;

  switch (type) {
    case 'SETUP_CHANNEL':
      if (ports && ports[0]) {
        worker.setupChannel(ports[0]);
      }
      break;
    case 'INIT':
      if (payload?.settings && payload?.keyset && payload?.uiPollingInterval) {
        worker.init(payload.settings, payload.keyset, payload.uiPollingInterval);
      }
      break;
    case 'START_SESSION':
      worker.startSession();
      break;
    case 'STOP_SESSION':
      if (payload?.reason) {
        worker.stopSession(payload.reason);
      }
      break;
    case 'CONFIRM_AUTO_END':
      worker.confirmAutoEnd();
      break;
    case 'REQUEST_END_SNAPSHOT':
      if (typeof payload?.timestamp === 'number' && Number.isFinite(payload.timestamp)) {
        worker.requestEndSnapshot(payload.timestamp);
      }
      break;
    case 'SWITCH_TIMER':
      if (payload?.timer) {
        worker.switchTimer(payload.timer, payload.timestamp);
      }
      break;
    case 'SWITCH_SPECIAL_KEY':
      if (payload?.specialKeyName) {
        worker.switchToSpecialKey(payload.specialKeyName, payload.timestamp);
      }
      break;
    case 'PROCESS_KEY':
      if (payload?.keyName !== undefined && payload?.keyCode !== undefined) {
        worker.processKey(payload.keyName, payload.keyCode, payload.timestamp);
      }
      break;
    case 'DELETE_LAST_KEY':
      worker.deleteLastKey(payload?.timestamp);
      break;
  }
};
