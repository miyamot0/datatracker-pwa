import { KeySet } from '@/types/keyset/core';
import { SavedSettings } from '@/lib/dtos/session-settings';
import { KeyManageType, KeyTiming, TimerSetting } from '@/types/timing';
import { SessionPollingIntervals, SessionRecorderPolling } from '@/types/settings/performance-settings';

const TIME_DELTA = 10; /** Polling interval in milliseconds */
const TIME_UNIT = 1000; /** Number of milliseconds in one second */
const INCREMENT = TIME_DELTA / TIME_UNIT; /** Increment value for timers, i.e., 20 hz */

/**
 * Utility functions for time handling
 */
export const getHighResTime = (): number => {
  return performance.now();
};

/**
 * Converts a performance timestamp to an ISO 8601 timestamp.
 * 
 * @param perfTime Performance timestamp in milliseconds since the performance time origin.
 * @returns ISO 8601 timestamp corresponding to the performance timestamp.
 */
export const formatTimestamp = (perfTime: number): string => {
  return new Date(performance.timeOrigin + perfTime).toJSON();
};

/**
 * Session state interface for better type safety
 */
export interface SessionState {
  secondsElapsedTotal: number;
  secondsElapsedFirst: number;
  secondsElapsedSecond: number;
  secondsElapsedThird: number;
  secondsElapsedActive: number;
  activeTimer: TimerSetting;
  startTime: number | null;
  isRunning: boolean;
  // Special duration key timer tracking
  specialKeyTimers: Map<string, number>;
  activeSpecialKey: string | null;
}

/**
 * Timer update payload interface
 */
export interface TimerUpdatePayload {
  total: number;
  first: number;
  second: number;
  third: number;
  active: number;
  activeTimer: TimerSetting;
  specialKeyTimers: Record<string, number>;
  activeSpecialKey: string | null;
}

/**
 * Session end result interface
 */
export interface SessionEndResult {
  reason: 'Completed' | 'Cancelled';
  keysPressed: KeyManageType[];
  systemKeysPressed: KeyManageType[];
  timers: {
    total: number;
    first: number;
    second: number;
    third: number;
  };
  specialKeyTimers: Record<string, number>;
  startTime: string | null;
  endTime: string;
}

/**
 * A snapshot of timer state and history indexes at a specific timestamp.
 */
interface RecorderHistoryPoint {
  timestamp: number;
  secondsElapsedTotal: number;
  secondsElapsedFirst: number;
  secondsElapsedSecond: number;
  secondsElapsedThird: number;
  secondsElapsedActive: number;
  activeTimer: TimerSetting;
  activeSpecialKeyIndex: number;
  eventJournalIndex: number;
  specialTimerCheckpointIndex: number;
}

/**
 * Snapshot of recorded key and system events.
 */
interface RecorderEventSnapshot {
  keysPressed: KeyManageType[];
  systemKeysPressed: KeyManageType[];
}

/**
 * An operation in the recorder event journal.
 */
type RecorderEventOperation =
  | { type: 'key'; event: KeyManageType }
  | { type: 'system'; event: KeyManageType }
  | { type: 'delete-key' };

/**
 * A chunk of packed timer history.
 */
interface RecorderHistoryChunk {
  length: number;
  timestamps: Float64Array;
  secondsElapsedTotal: Float64Array;
  secondsElapsedFirst: Float64Array;
  secondsElapsedSecond: Float64Array;
  secondsElapsedThird: Float64Array;
  secondsElapsedActive: Float64Array;
  activeTimer: Uint8Array;
  activeSpecialKeyIndex: Int32Array;
  eventJournalIndex: Uint32Array;
  specialTimerCheckpointIndex: Uint32Array;
}

const HISTORY_CHUNK_SIZE = 4096;
const TIMER_SETTINGS: TimerSetting[] = ['Primary', 'Secondary', 'Tertiary', 'Special', 'Stopped'];

/**
 * Packed checkpoints avoid allocating a SessionState and Map on every 10 ms
 * tick. Keep checkpoints for the full session: a delayed snapshot may refer to
 * any earlier instant, including after automatic completion. Timestamps are
 * relative to the worker's performance time origin and are appended in order.
 */
class RecorderHistory {
  private chunks: RecorderHistoryChunk[] = [];
  length = 0;

  /** Stores timer state alongside indexes into the event and special-timer histories. */
  append(
    timestamp: number,
    state: SessionState,
    activeSpecialKeyIndex: number,
    eventJournalIndex: number,
    specialTimerCheckpointIndex: number,
  ): void {
    let chunk = this.chunks[this.chunks.length - 1];
    if (!chunk || chunk.length === HISTORY_CHUNK_SIZE) {
      chunk = {
        length: 0,
        timestamps: new Float64Array(HISTORY_CHUNK_SIZE),
        secondsElapsedTotal: new Float64Array(HISTORY_CHUNK_SIZE),
        secondsElapsedFirst: new Float64Array(HISTORY_CHUNK_SIZE),
        secondsElapsedSecond: new Float64Array(HISTORY_CHUNK_SIZE),
        secondsElapsedThird: new Float64Array(HISTORY_CHUNK_SIZE),
        secondsElapsedActive: new Float64Array(HISTORY_CHUNK_SIZE),
        activeTimer: new Uint8Array(HISTORY_CHUNK_SIZE),
        activeSpecialKeyIndex: new Int32Array(HISTORY_CHUNK_SIZE),
        eventJournalIndex: new Uint32Array(HISTORY_CHUNK_SIZE),
        specialTimerCheckpointIndex: new Uint32Array(HISTORY_CHUNK_SIZE),
      };
      this.chunks.push(chunk);
    }

    const index = chunk.length;
    chunk.timestamps[index] = timestamp;
    chunk.secondsElapsedTotal[index] = state.secondsElapsedTotal;
    chunk.secondsElapsedFirst[index] = state.secondsElapsedFirst;
    chunk.secondsElapsedSecond[index] = state.secondsElapsedSecond;
    chunk.secondsElapsedThird[index] = state.secondsElapsedThird;
    chunk.secondsElapsedActive[index] = state.secondsElapsedActive;
    chunk.activeTimer[index] = TIMER_SETTINGS.indexOf(state.activeTimer);
    chunk.activeSpecialKeyIndex[index] = activeSpecialKeyIndex;
    chunk.eventJournalIndex[index] = eventJournalIndex;
    chunk.specialTimerCheckpointIndex[index] = specialTimerCheckpointIndex;
    chunk.length += 1;
    this.length += 1;
  }

  timestampAt(index: number): number {
    const chunk = this.chunks[Math.floor(index / HISTORY_CHUNK_SIZE)];
    return chunk?.timestamps[index % HISTORY_CHUNK_SIZE] ?? Number.NEGATIVE_INFINITY;
  }

  at(index: number): RecorderHistoryPoint | undefined {
    if (index < 0 || index >= this.length) return undefined;
    const chunk = this.chunks[Math.floor(index / HISTORY_CHUNK_SIZE)];
    if (!chunk) return undefined;
    const offset = index % HISTORY_CHUNK_SIZE;
    return {
      timestamp: chunk.timestamps[offset],
      secondsElapsedTotal: chunk.secondsElapsedTotal[offset],
      secondsElapsedFirst: chunk.secondsElapsedFirst[offset],
      secondsElapsedSecond: chunk.secondsElapsedSecond[offset],
      secondsElapsedThird: chunk.secondsElapsedThird[offset],
      secondsElapsedActive: chunk.secondsElapsedActive[offset],
      activeTimer: TIMER_SETTINGS[chunk.activeTimer[offset]] ?? 'Stopped',
      activeSpecialKeyIndex: chunk.activeSpecialKeyIndex[offset],
      eventJournalIndex: chunk.eventJournalIndex[offset],
      specialTimerCheckpointIndex: chunk.specialTimerCheckpointIndex[offset],
    };
  }

  /** Returns the last checkpoint at or before the timestamp, or -1 if none exists. */
  indexAtOrBefore(timestamp: number): number {
    let low = 0;
    let high = this.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.timestampAt(middle) <= timestamp) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  latestAtOrBefore(timestamp: number): RecorderHistoryPoint | undefined {
    return this.at(this.indexAtOrBefore(timestamp));
  }

  /** Removes later checkpoints before replaying timer ticks that overtook an input. */
  truncate(length: number): void {
    this.length = length;
    const chunkCount = Math.ceil(length / HISTORY_CHUNK_SIZE);
    this.chunks.length = chunkCount;
    if (chunkCount) {
      this.chunks[chunkCount - 1].length = length - (chunkCount - 1) * HISTORY_CHUNK_SIZE;
    }
  }
}

interface RecorderTimeline {
  history: RecorderHistory;
  eventJournal: RecorderEventOperation[];
  startTime: number | null;
  completedAt: number | null;
  specialTimerKeys: string[];
  specialTimerCheckpoints: Readonly<Record<string, number>>[];
}

/**
 * Core session recording logic separated from web worker implementation
 */
export class SessionRecorderCore {
  private settings: SavedSettings | null = null;
  private keyset: KeySet | null = null;
  private keysPressed: KeyManageType[] = [];
  private systemKeysPressed: KeyManageType[] = [];
  private state: SessionState;
  private uiUpdateInterval: number = 100;
  private history = new RecorderHistory();
  private eventJournal: RecorderEventOperation[] = [];
  private specialTimerKeys: string[] = [];
  private specialTimerKeyIndexes = new Map<string, number>();
  private specialTimerCheckpoints: Readonly<Record<string, number>>[] = [];
  private specialTimerCheckpointIndex = 0;
  private completedTimeline: RecorderTimeline | null = null;
  private lastInputTime: number | null = null;
  private replayedAutomaticEnd = false;

  constructor() {
    this.state = this.createInitialState();
  }

  /**
   * Creates the initial state for the session recorder
   */
  private createInitialState(): SessionState {
    return {
      secondsElapsedTotal: 0,
      secondsElapsedFirst: 0,
      secondsElapsedSecond: 0,
      secondsElapsedThird: 0,
      secondsElapsedActive: 0,
      activeTimer: 'Stopped',
      startTime: null,
      isRunning: false,
      specialKeyTimers: new Map(),
      activeSpecialKey: null,
    };
  }

  /**
   * Initializes the session recorder with settings and keyset
   */
  init(settings: SavedSettings, keyset: KeySet, uiPollingInterval: SessionRecorderPolling): void {
    this.settings = settings;
    this.keyset = keyset;
    this.uiUpdateInterval = SessionPollingIntervals[uiPollingInterval] ?? SessionPollingIntervals.course;
    this.completedTimeline = null;
    this.resetState();

    // Initialize special key timers
    if (this.keyset?.SpecialDurationKeys) {
      this.state.specialKeyTimers.clear();
      this.keyset.SpecialDurationKeys.forEach((key) => {
        this.state.specialKeyTimers.set(key.KeyName, 0);
      });
    }
    this.specialTimerKeys = (this.keyset.SpecialDurationKeys ?? []).map((key) => key.KeyName);
    this.specialTimerKeyIndexes = new Map(this.specialTimerKeys.map((key, index) => [key, index]));
    this.specialTimerCheckpoints = [];
    this.specialTimerCheckpointIndex = 0;
    this.lastInputTime = null;
    this.replayedAutomaticEnd = false;
    this.refreshSpecialTimerCheckpoint();
  }

  /**
   * Resets the state of the session recorder
   */
  resetState(): void {
    this.keysPressed = [];
    this.systemKeysPressed = [];
    this.state = this.createInitialState();
    this.history = new RecorderHistory();
    this.eventJournal = [];
    this.specialTimerKeys = [];
    this.specialTimerKeyIndexes = new Map();
    this.specialTimerCheckpoints = [];
    this.specialTimerCheckpointIndex = 0;
    this.lastInputTime = null;
    this.replayedAutomaticEnd = false;
  }

  /**
   * Starts a new session
   */
  startSession(): { systemEvents: KeyManageType[]; startTime: number } | null {
    if (!this.settings || this.state.isRunning) return null;

    const sessionStartTimestamp = getHighResTime();
    this.state.startTime = sessionStartTimestamp;
    this.state.isRunning = true;
    this.state.activeTimer = 'Primary';
    this.state.secondsElapsedActive = 0;

    // Create initial system events
    const sessionStartEvent = this.createSystemEvent(
      'Enter',
      13,
      'Start of Session',
      this.state.activeTimer as KeyTiming,
      'Start',
      sessionStartTimestamp,
    );

    const primaryStartEvent = this.createSystemEvent('Primary', 0, 'Start of Primary', 'Primary' as KeyTiming, 'Start');

    const systemEvents = [sessionStartEvent, primaryStartEvent];
    this.systemKeysPressed.push(...systemEvents);
    this.recordSystemEvents(systemEvents);
    this.recordHistory();

    return { systemEvents, startTime: sessionStartTimestamp };
  }

  /**
   * Updates timers and returns whether session should end
   * @param timestamp - Optional worker-relative timestamp for a replayed tick.
   */
  updateTimers(timestamp?: number): { shouldEnd: boolean; timerUpdate?: TimerUpdatePayload } {
    if (!this.settings || !this.state.isRunning) {
      return { shouldEnd: false };
    }

    // Check if session should end after this update cycle
    const shouldEnd = this.checkSessionEnd();

    // Update timers - exclusive logic: only one timer type should be active at a time
    this.state.secondsElapsedTotal += INCREMENT;
    this.state.secondsElapsedActive += INCREMENT;

    // Increment timers exclusively based on what's currently active
    if (this.state.activeSpecialKey) {
      // Special key timer is active - ONLY increment the special key timer
      const currentValue = this.state.specialKeyTimers.get(this.state.activeSpecialKey) || 0;
      this.state.specialKeyTimers.set(this.state.activeSpecialKey, currentValue + INCREMENT);
    } else {
      // Standard timer is active - increment the appropriate standard timer
      switch (this.state.activeTimer) {
        case 'Primary':
          this.state.secondsElapsedFirst += INCREMENT;
          break;
        case 'Secondary':
          this.state.secondsElapsedSecond += INCREMENT;
          break;
        case 'Tertiary':
          this.state.secondsElapsedThird += INCREMENT;
          break;
      }
    }

    // Convert Map to Record for payload
    const specialKeyTimersRecord: Record<string, number> = {};
    this.state.specialKeyTimers.forEach((value, key) => {
      specialKeyTimersRecord[key] = value;
    });

    let timerUpdate: TimerUpdatePayload = {
      total: this.state.secondsElapsedTotal,
      first: this.state.secondsElapsedFirst,
      second: this.state.secondsElapsedSecond,
      third: this.state.secondsElapsedThird,
      active: this.state.secondsElapsedActive,
      activeTimer: this.state.activeTimer,
      specialKeyTimers: specialKeyTimersRecord,
      activeSpecialKey: this.state.activeSpecialKey,
    };

    if (shouldEnd) {
      if (this.settings.TimerOption === 'End on Total Time') {
        timerUpdate = {
          ...timerUpdate,
          total: Math.floor(this.state.secondsElapsedTotal),
        };
      } else if (this.settings.TimerOption === 'End on Timer #1') {
        timerUpdate = {
          ...timerUpdate,
          first: Math.floor(this.state.secondsElapsedFirst),
        };
      } else if (this.settings.TimerOption === 'End on Timer #2') {
        timerUpdate = {
          ...timerUpdate,
          second: Math.floor(this.state.secondsElapsedSecond),
        };
      } else if (this.settings.TimerOption === 'End on Timer #3') {
        timerUpdate = {
          ...timerUpdate,
          third: Math.floor(this.state.secondsElapsedThird),
        };
      } else if (typeof this.settings.TimerOption === 'number') {
        const specialKeyName = this.keyset?.SpecialDurationKeys.find(
          (key) => key.KeyCode === this.settings!.TimerOption,
        )?.KeyName;

        if (specialKeyName) {
          timerUpdate = {
            ...timerUpdate,
            specialKeyTimers: {
              ...timerUpdate.specialKeyTimers,
              [specialKeyName]: Math.floor(this.state.specialKeyTimers.get(specialKeyName) || 0),
            },
          };
        }
      }
    }

    this.recordHistory(timestamp);
    return { shouldEnd, timerUpdate };
  }

  /**
   * Checks if the session should end after the next timer increment
   */
  private checkSessionEnd(): boolean {
    if (!this.settings) return false;

    // Primary timer always increments, so check it first
    if (this.settings.TimerOption === 'End on Primary Timer') {
      return this.state.secondsElapsedTotal > this.settings.DurationS;
    }

    // For standard timers, only check if the target timer is currently active
    if (this.settings.TimerOption === 'End on Timer #1' && this.state.activeTimer === 'Primary') {
      return this.state.secondsElapsedFirst > this.settings.DurationS;
    }

    if (this.settings.TimerOption === 'End on Timer #2' && this.state.activeTimer === 'Secondary') {
      return this.state.secondsElapsedSecond > this.settings.DurationS;
    }

    if (this.settings.TimerOption === 'End on Timer #3' && this.state.activeTimer === 'Tertiary') {
      return this.state.secondsElapsedThird > this.settings.DurationS;
    }

    // For special duration keys, check if the target key has reached duration
    if (this.keyset?.SpecialDurationKeys) {
      const specialKey = this.keyset.SpecialDurationKeys.find((key) => this.settings!.TimerOption === key.KeyCode);
      if (specialKey) {
        const specialKeyTime = this.state.specialKeyTimers.get(specialKey.KeyName) || 0;

        // If this special key is currently active, check with the increment
        if (this.state.activeSpecialKey === specialKey.KeyName) {
          const shouldEnd = specialKeyTime > this.settings.DurationS;
          return shouldEnd;
        }

        const shouldEnd = specialKeyTime > this.settings.DurationS;

        return shouldEnd;
      } else {
        console.error(`No matching special key found for TimerOption: ${this.settings.TimerOption}`);
      }
    }

    return false;
  }

  /**
   * Switches the active timer
   * @param timestamp - Optional epoch timestamp of the input, in milliseconds.
   */
  switchTimer(timer: 'Primary' | 'Secondary' | 'Tertiary', timestamp?: number): KeyManageType[] | null {
    if (timestamp !== undefined) {
      return this.applyInputAt(timestamp, (time) => this.switchTimerAt(timer, time));
    }
    return this.switchTimerAt(timer, getHighResTime());
  }

  /** Applies a numbered-timer switch at a worker-relative timestamp. */
  private switchTimerAt(timer: 'Primary' | 'Secondary' | 'Tertiary', time: number): KeyManageType[] | null {
    if (!this.state.isRunning) return null;

    // Don't switch if we're already on the target standard timer AND no special key is active
    if (this.state.activeTimer === timer && !this.state.activeSpecialKey) {
      return null;
    }

    // Create end event for previous timer (standard or special)
    const endEvent = this.createEndEventForCurrentTimer(time);

    // Clear active special key if switching from special to standard timer
    if (this.state.activeSpecialKey) {
      this.state.activeSpecialKey = null;
    }

    // Switch to new timer
    this.state.activeTimer = timer;
    this.state.secondsElapsedActive = 0;

    // Create start event for new timer
    const startEvent = this.createSystemEvent(
      this.state.activeTimer,
      0,
      `Start of ${timer}`,
      timer as KeyTiming,
      'Start',
      time,
    );

    const systemEvents = [endEvent, startEvent];
    this.systemKeysPressed.push(...systemEvents);
    this.recordSystemEvents(systemEvents);
    this.refreshSpecialTimerCheckpoint();
    this.recordHistory(time);

    return systemEvents;
  }

  /**
   * Switches to a special duration key timer
   * @param timestamp - Optional epoch timestamp of the input, in milliseconds.
   */
  switchToSpecialKey(keyName: string, timestamp?: number): KeyManageType[] | null {
    if (timestamp !== undefined) {
      return this.applyInputAt(timestamp, (time) => this.switchToSpecialKeyAt(keyName, time));
    }
    return this.switchToSpecialKeyAt(keyName, getHighResTime());
  }

  /** Applies a special-timer switch at a worker-relative timestamp. */
  private switchToSpecialKeyAt(keyName: string, time: number): KeyManageType[] | null {
    if (!this.state.isRunning || !this.state.specialKeyTimers.has(keyName) || this.state.activeSpecialKey === keyName) {
      return null;
    }

    // Create end event for previous timer (standard or special)
    const endEvent = this.createEndEventForCurrentTimer(time);

    // Clear standard timer and switch to special key
    this.state.activeTimer = 'Special';
    this.state.activeSpecialKey = keyName;
    this.state.secondsElapsedActive = this.state.specialKeyTimers.get(keyName) || 0;

    // Create start event for special key
    const startEvent = this.createSystemEvent(
      keyName,
      0,
      `Start of ${keyName}`,
      'Special' as KeyTiming, // Special keys use Special timing
      'Start',
      time,
    );

    const systemEvents = [endEvent, startEvent];
    this.systemKeysPressed.push(...systemEvents);
    this.recordSystemEvents(systemEvents);
    this.refreshSpecialTimerCheckpoint();
    this.recordHistory(time);

    return systemEvents;
  }

  /**
   * Creates an end event for the currently active timer
   */
  private createEndEventForCurrentTimer(timestamp?: number): KeyManageType {
    if (this.state.activeSpecialKey) {
      // Currently on a special key
      return this.createSystemEvent(
        this.state.activeSpecialKey,
        0,
        `End of ${this.state.activeSpecialKey}`,
        'Special' as KeyTiming,
        'End',
        timestamp,
      );
    } else {
      // Currently on a standard timer
      return this.createSystemEvent(
        this.state.activeTimer,
        0,
        `End of ${this.state.activeTimer}`,
        this.state.activeTimer as KeyTiming,
        'End',
        timestamp,
      );
    }
  }

  /**
   * Processes a key press
   * @param timestamp - Optional epoch timestamp of the input, in milliseconds.
   */
  processKey(keyName: string, keyCode: number, timestamp?: number): { key: KeyManageType; totalKeys: number } | null {
    if (timestamp !== undefined) {
      return this.applyInputAt(timestamp, (time) => this.processKeyAt(keyName, keyCode, time));
    }
    return this.processKeyAt(keyName, keyCode, getHighResTime());
  }

  /** Records a behavior key at a worker-relative timestamp. */
  private processKeyAt(
    _keyName: string,
    keyCode: number,
    keyTimestamp: number,
  ): { key: KeyManageType; totalKeys: number } | null {
    if (!this.state.isRunning || !this.keyset) return null;

    const isFreq = this.keyset.FrequencyKeys.some((key) => key.KeyCode === keyCode);
    // Note: Multiple duration types
    const isDur =
      this.keyset.DurationKeys.some((key) => key.KeyCode === keyCode) ||
      this.keyset.ScorableDurationKeys.some((key) => key.KeyCode === keyCode);

    if (!isFreq && !isDur) return null;

    let keyEvent: KeyManageType | null = null;

    // Create entry if relevant Frequency key found
    if (isFreq) {
      const freqKey = this.keyset.FrequencyKeys.find((key) => key.KeyCode === keyCode);
      if (!freqKey) return null;

      keyEvent = this.createKeyEvent(
        freqKey.KeyName,
        freqKey.KeyCode,
        freqKey.KeyDescription,
        'Frequency',
        keyTimestamp,
      );
    }

    // Create entry if relevant Duration key found
    if (isDur) {
      const durKey =
        this.keyset.DurationKeys.find((key) => key.KeyCode === keyCode) ||
        this.keyset.ScorableDurationKeys.find((key) => key.KeyCode === keyCode);

      if (!durKey) return null;

      keyEvent = this.createKeyEvent(durKey.KeyName, durKey.KeyCode, durKey.KeyDescription, 'Duration', keyTimestamp);
    }

    if (keyEvent) {
      this.keysPressed.push(keyEvent);
      this.eventJournal.push({ type: 'key', event: keyEvent });
      this.recordHistory(keyTimestamp);
      return {
        key: keyEvent,
        totalKeys: this.keysPressed.length,
      };
    }

    return null;
  }

  /**
   * Deletes the last recorded key
   * @param timestamp - Optional epoch timestamp of the input, in milliseconds.
   */
  deleteLastKey(timestamp?: number): { deletedKey: KeyManageType; totalKeys: number } | null {
    if (timestamp !== undefined) {
      return this.applyInputAt(timestamp, (time) => this.deleteLastKeyAt(time));
    }
    return this.deleteLastKeyAt(getHighResTime());
  }

  /** Journals a deletion at a worker-relative timestamp for historical snapshots. */
  private deleteLastKeyAt(time: number): { deletedKey: KeyManageType; totalKeys: number } | null {
    if (this.keysPressed.length === 0) return null;

    const deletedKey = this.keysPressed.pop();
    if (!deletedKey) return null;
    this.eventJournal.push({ type: 'delete-key' });
    this.recordHistory(time);

    return {
      deletedKey,
      totalKeys: this.keysPressed.length,
    };
  }

  /**
   * Ends the session
   */
  endSession(reason: 'Completed' | 'Cancelled'): SessionEndResult {
    this.state.isRunning = false;
    const sessionEndTimestamp = getHighResTime();
    const endTime = formatTimestamp(sessionEndTimestamp);
    const endTimeDate = new Date(endTime);

    // Create final system events using the helper method
    const endTimerEvent = this.createEndEventForCurrentTimer(sessionEndTimestamp);
    endTimerEvent.TimePressed = endTimeDate;

    // Close any open duration bouts before the end-of-session marker so interval
    // calculations always receive even start/end pairs.
    const autoClosedDurationEvents = this.createAutoClosedDurationEvents(sessionEndTimestamp);
    autoClosedDurationEvents.forEach((event) => {
      event.TimePressed = endTimeDate;
    });

    const endSessionEvent = this.createSystemEvent(
      'Escape',
      0,
      'End of Session',
      'Primary' as KeyTiming,
      'End',
      sessionEndTimestamp,
    );
    endSessionEvent.TimePressed = endTimeDate;

    const finalSystemKeys = [...this.systemKeysPressed, endTimerEvent, endSessionEvent];

    // Convert special key timers Map to Record
    const specialKeyTimersRecord: Record<string, number> = {};
    this.state.specialKeyTimers.forEach((value, key) => {
      specialKeyTimersRecord[key] = value;
    });

    const result: SessionEndResult = {
      reason,
      keysPressed: [...this.keysPressed, ...autoClosedDurationEvents],
      systemKeysPressed: finalSystemKeys,
      timers: {
        total: this.state.secondsElapsedTotal,
        first: this.state.secondsElapsedFirst,
        second: this.state.secondsElapsedSecond,
        third: this.state.secondsElapsedThird,
      },
      specialKeyTimers: specialKeyTimersRecord,
      startTime: this.state.startTime !== null ? formatTimestamp(this.state.startTime) : null,
      endTime,
    };

    this.completedTimeline = {
      history: this.history,
      eventJournal: this.eventJournal,
      startTime: this.state.startTime,
      completedAt: performance.timeOrigin + sessionEndTimestamp,
      specialTimerKeys: this.specialTimerKeys,
      specialTimerCheckpoints: this.specialTimerCheckpoints,
    };

    // Reset state for potential reuse
    this.resetState();

    return result;
  }

  /**
   * Builds a frozen cancellation result for an epoch timestamp without changing
   * the active session. History survives automatic completion for delayed requests.
   * @param timestamp - Requested endpoint as milliseconds since the Unix epoch.
   * @returns The snapshot, or null if history is unavailable or the request is after completion.
   */
  snapshotSession(timestamp: number): SessionEndResult | null {
    if (!Number.isFinite(timestamp)) return null;

    const timeline: RecorderTimeline | null = this.state.isRunning
      ? {
        history: this.history,
        eventJournal: this.eventJournal,
        startTime: this.state.startTime,
        completedAt: null,
        specialTimerKeys: this.specialTimerKeys,
        specialTimerCheckpoints: this.specialTimerCheckpoints,
      }
      : this.completedTimeline;
    if (!timeline?.history.length) return null;
    if (timeline.completedAt !== null && timestamp > timeline.completedAt) return null;

    const requestedPerfTime = timestamp - performance.timeOrigin;
    let point = timeline.history.latestAtOrBefore(requestedPerfTime);

    // The request can cross the worker boundary just as the session starts;
    // in that narrow race, retain the first valid session state rather than
    // dropping the snapshot response.
    point ??= timeline.history.at(0);
    if (!point) return null;
    return this.resultAt(timeline, point, timestamp, 'Cancelled');
  }

  /**
   * Builds a result from a checkpoint without mutating the live session.
   * Timer values come from the checkpoint; closing event times use the supplied epoch timestamp.
   */
  private resultAt(
    timeline: RecorderTimeline,
    point: RecorderHistoryPoint,
    timestamp: number,
    reason: SessionEndResult['reason'],
  ): SessionEndResult {
    const requestedPerfTime = point.timestamp;
    const { keysPressed, systemKeysPressed } = this.replayEventJournal(timeline.eventJournal, point.eventJournalIndex);
    const activeSpecialKey = timeline.specialTimerKeys[point.activeSpecialKeyIndex] ?? null;
    const historicalState = { ...point, activeSpecialKey };
    const activeTimer = activeSpecialKey ? 'Special' : point.activeTimer;
    const closingTimerEvent = this.createEndEventForState(historicalState, requestedPerfTime);
    const autoClosedDurationEvents = this.createAutoClosedDurationEvents(
      requestedPerfTime,
      keysPressed,
      point.secondsElapsedTotal,
      activeTimer,
    );
    autoClosedDurationEvents.forEach((event) => {
      event.TimePressed = new Date(timestamp);
    });
    const endSessionEvent = this.createSystemEvent(
      'Escape',
      0,
      'End of Session',
      'Primary' as KeyTiming,
      'End',
      requestedPerfTime,
      point.secondsElapsedTotal,
    );
    closingTimerEvent.TimePressed = new Date(timestamp);
    endSessionEvent.TimePressed = new Date(timestamp);
    const specialKeyTimersRecord = {
      ...(timeline.specialTimerCheckpoints[point.specialTimerCheckpointIndex] ?? {}),
    };
    if (activeSpecialKey) {
      specialKeyTimersRecord[activeSpecialKey] = point.secondsElapsedActive;
    }

    return {
      reason,
      keysPressed: [...keysPressed, ...autoClosedDurationEvents],
      systemKeysPressed: [...systemKeysPressed, closingTimerEvent, endSessionEvent],
      timers: {
        total: point.secondsElapsedTotal,
        first: point.secondsElapsedFirst,
        second: point.secondsElapsedSecond,
        third: point.secondsElapsedThird,
      },
      specialKeyTimers: specialKeyTimersRecord,
      startTime: timeline.startTime !== null ? formatTimestamp(timeline.startTime) : null,
      endTime: new Date(timestamp).toJSON(),
    };
  }

  /**
   * Finalizes at the first valid automatic endpoint after processing delayed inputs.
   * Retains history for earlier snapshot requests and resets the live session.
   * @param atOrBefore - Optional latest eligible endpoint, in epoch milliseconds.
   * @returns The completed result, or null without resetting if no eligible endpoint exists.
   */
  completeAutomatically(atOrBefore?: number): SessionEndResult | null {
    if (!this.state.isRunning || !this.settings) return null;
    const timeline: RecorderTimeline = {
      history: this.history,
      eventJournal: this.eventJournal,
      startTime: this.state.startTime,
      completedAt: null,
      specialTimerKeys: this.specialTimerKeys,
      specialTimerCheckpoints: this.specialTimerCheckpoints,
    };
    let previous = this.history.at(0);
    for (let index = 1; index < this.history.length; index += 1) {
      const current = this.history.at(index);
      if (!current || !previous) throw new Error('Recorder timer history is incomplete.');
      if (current.secondsElapsedTotal > previous.secondsElapsedTotal && this.shouldEndAt(previous, timeline)) {
        const timestamp = performance.timeOrigin + current.timestamp;
        if (atOrBefore !== undefined && timestamp > atOrBefore) return null;
        const result = this.resultAt(timeline, current, timestamp, 'Completed');
        timeline.completedAt = timestamp;
        this.completedTimeline = timeline;
        this.resetState();
        return result;
      }
      previous = current;
    }
    return null;
  }

  /** Evaluates the configured end condition against a historical timer checkpoint. */
  private shouldEndAt(point: RecorderHistoryPoint, timeline: RecorderTimeline): boolean {
    if (!this.settings) return false;
    const { TimerOption, DurationS } = this.settings;
    if (TimerOption === 'End on Primary Timer') return point.secondsElapsedTotal > DurationS;
    if (TimerOption === 'End on Timer #1' && point.activeTimer === 'Primary') {
      return point.secondsElapsedFirst > DurationS;
    }
    if (TimerOption === 'End on Timer #2' && point.activeTimer === 'Secondary') {
      return point.secondsElapsedSecond > DurationS;
    }
    if (TimerOption === 'End on Timer #3' && point.activeTimer === 'Tertiary') {
      return point.secondsElapsedThird > DurationS;
    }
    const key = this.keyset?.SpecialDurationKeys?.find((item) => item.KeyCode === TimerOption)?.KeyName;
    if (!key) return false;
    const active = timeline.specialTimerKeys[point.activeSpecialKeyIndex];
    const value = active === key
      ? point.secondsElapsedActive
      : (timeline.specialTimerCheckpoints[point.specialTimerCheckpointIndex]?.[key] ?? 0);
    return value > DurationS;
  }

  /**
   * Creates synthetic duration end events for any duration keys with an odd
   * number of presses when the session ends.
   * @param timestamp The timestamp to use for the synthetic events (should be session end time)
   * @returns An array of synthetic key events to close out any open duration bouts
   */
  private createAutoClosedDurationEvents(
    timestamp: number,
    keysPressed: readonly KeyManageType[] = this.keysPressed,
    timeIntoSession: number = this.state.secondsElapsedTotal,
    activeTimer: TimerSetting = this.state.activeTimer,
  ): KeyManageType[] {
    if (!this.keyset) return [];

    const uniqueDurationKeysByCode = new Map<number, KeySet['DurationKeys'][number]>();

    // Note Pull all relevant keys into map (But not special Timer Durations)
    [...(this.keyset.DurationKeys || []), ...(this.keyset.ScorableDurationKeys || [])].forEach((durationKey) => {
      if (!uniqueDurationKeysByCode.has(durationKey.KeyCode)) {
        uniqueDurationKeysByCode.set(durationKey.KeyCode, durationKey);
      }
    });

    const allDurationKeys = [...uniqueDurationKeysByCode.values()];

    // Bail if no duration keys
    if (allDurationKeys.length === 0) return [];

    const durationPressCountsByCode = new Map<number, number>();

    // Generate tally of relevant duration key presses by key code
    keysPressed.forEach((keyEvent) => {
      if (keyEvent.KeyType !== 'Duration') return;
      durationPressCountsByCode.set(keyEvent.KeyCode, (durationPressCountsByCode.get(keyEvent.KeyCode) || 0) + 1);
    });

    const autoCloseEvents: KeyManageType[] = [];

    // For each duration key, if it has an odd number of presses, create a synthetic end event to close it out
    allDurationKeys.forEach((durationKey) => {
      const pressCount = durationPressCountsByCode.get(durationKey.KeyCode) || 0;
      if (pressCount % 2 === 0) return;

      autoCloseEvents.push(
        this.createKeyEvent(
          durationKey.KeyName,
          durationKey.KeyCode,
          durationKey.KeyDescription,
          'Duration',
          timestamp,
          activeTimer,
          timeIntoSession,
        ),
      );
    });

    return autoCloseEvents;
  }

  /**
   * Creates a system event
   */
  private createSystemEvent(
    keyName: string,
    keyCode: number,
    description: string,
    keyTiming: KeyTiming,
    scheduleIndicator: 'Start' | 'End',
    timestamp?: number,
    timeIntoSession: number = this.state.secondsElapsedTotal,
  ): KeyManageType {
    const eventTime = timestamp ?? getHighResTime();
    return {
      KeyName: keyName,
      KeyCode: keyCode,
      KeyDescription: description,
      TimePressed: new Date(performance.timeOrigin + eventTime),
      KeyScheduleRecording: keyTiming,
      KeyType: 'System',
      TimeIntoSession: timeIntoSession,
      ScheduleIndicator: scheduleIndicator,
    };
  }

  /**
   * Creates a key event
   */
  private createKeyEvent(
    keyName: string,
    keyCode: number,
    description: string,
    keyType: 'Frequency' | 'Duration',
    timestamp: number,
    activeTimer: TimerSetting = this.state.activeTimer,
    timeIntoSession: number = this.state.secondsElapsedTotal,
  ): KeyManageType {
    return {
      KeyName: keyName,
      KeyCode: keyCode,
      KeyDescription: description,
      TimePressed: new Date(performance.timeOrigin + timestamp),
      KeyScheduleRecording: activeTimer as KeyTiming,
      KeyType: keyType,
      TimeIntoSession: timeIntoSession,
    };
  }

  /** Creates the closing timer event for historical state rather than live state. */
  private createEndEventForState(
    state: { activeSpecialKey: string | null; activeTimer: TimerSetting; secondsElapsedTotal: number },
    timestamp: number,
  ): KeyManageType {
    if (state.activeSpecialKey) {
      return this.createSystemEvent(
        state.activeSpecialKey,
        0,
        `End of ${state.activeSpecialKey}`,
        'Special' as KeyTiming,
        'End',
        timestamp,
        state.secondsElapsedTotal,
      );
    }

    return this.createSystemEvent(
      state.activeTimer,
      0,
      `End of ${state.activeTimer}`,
      state.activeTimer as KeyTiming,
      'End',
      timestamp,
      state.secondsElapsedTotal,
    );
  }

  /**
   * Applies an epoch-timestamped input in order, rewinding and replaying worker
   * ticks that overtook it. The callback receives a worker-relative timestamp.
   */
  private applyInputAt<T>(timestamp: number, apply: (time: number) => T): T {
    if (!Number.isFinite(timestamp)) throw new Error('Invalid recorder input timestamp.');
    const requested = timestamp - performance.timeOrigin;
    const time = Math.max(requested, this.lastInputTime ?? Number.NEGATIVE_INFINITY, this.state.startTime ?? requested);
    this.lastInputTime = time;
    const index = this.history.indexAtOrBefore(time);
    const point = this.history.at(index);
    if (!this.state.isRunning || !point) return apply(time);

    // Input messages are ordered, but worker timer ticks can overtake them.
    const ticks: number[] = [];
    let previousTotal = point.secondsElapsedTotal;
    for (let i = index + 1; i < this.history.length; i += 1) {
      const later = this.history.at(i);
      if (!later) throw new Error('Recorder timer history is incomplete.');
      if (later.secondsElapsedTotal > previousTotal) ticks.push(later.timestamp);
      previousTotal = later.secondsElapsedTotal;
    }

    if (ticks.length === 0) return apply(time);

    const activeSpecialKey = this.specialTimerKeys[point.activeSpecialKeyIndex] ?? null;
    const specialTimers = { ...this.specialTimerCheckpoints[point.specialTimerCheckpointIndex] };
    if (activeSpecialKey) specialTimers[activeSpecialKey] = point.secondsElapsedActive;
    this.state = {
      secondsElapsedTotal: point.secondsElapsedTotal,
      secondsElapsedFirst: point.secondsElapsedFirst,
      secondsElapsedSecond: point.secondsElapsedSecond,
      secondsElapsedThird: point.secondsElapsedThird,
      secondsElapsedActive: point.secondsElapsedActive,
      activeTimer: point.activeTimer,
      startTime: this.state.startTime,
      isRunning: true,
      specialKeyTimers: new Map(Object.entries(specialTimers)),
      activeSpecialKey,
    };
    if (point.eventJournalIndex !== this.eventJournal.length) {
      const events = this.replayEventJournal(this.eventJournal, point.eventJournalIndex);
      this.keysPressed = events.keysPressed;
      this.systemKeysPressed = events.systemKeysPressed;
      this.eventJournal.length = point.eventJournalIndex;
    }
    this.specialTimerCheckpointIndex = point.specialTimerCheckpointIndex;
    this.specialTimerCheckpoints.length = point.specialTimerCheckpointIndex + 1;
    this.history.truncate(index + 1);
    const result = apply(time);
    for (const tick of ticks) {
      if (this.updateTimers(tick).shouldEnd) this.replayedAutomaticEnd = true;
    }
    return result;
  }

  /** Returns and clears whether replay revealed an automatic endpoint. */
  takeReplayedAutomaticEnd(): boolean {
    const shouldEnd = this.replayedAutomaticEnd;
    this.replayedAutomaticEnd = false;
    return shouldEnd;
  }

  /** Records the current state and journal positions using worker-relative time. */
  private recordHistory(timestamp: number = getHighResTime()): void {
    this.history.append(
      timestamp,
      this.state,
      this.state.activeSpecialKey ? (this.specialTimerKeyIndexes.get(this.state.activeSpecialKey) ?? -1) : -1,
      this.eventJournal.length,
      this.specialTimerCheckpointIndex,
    );
  }

  private recordSystemEvents(events: readonly KeyManageType[]): void {
    events.forEach((event) => this.eventJournal.push({ type: 'system', event }));
  }

  /** Replays an append/delete journal so historical event storage stays linear. */
  private replayEventJournal(
    journal: readonly RecorderEventOperation[],
    length: number,
  ): RecorderEventSnapshot {
    const keysPressed: KeyManageType[] = [];
    const systemKeysPressed: KeyManageType[] = [];
    for (let index = 0; index < length; index += 1) {
      const operation = journal[index];
      if (!operation) continue;
      if (operation.type === 'key') {
        keysPressed.push(operation.event);
      } else if (operation.type === 'system') {
        systemKeysPressed.push(operation.event);
      } else {
        keysPressed.pop();
      }
    }

    return { keysPressed, systemKeysPressed };
  }

  /** Saves special-timer values at a switch so older checkpoints remain reconstructible. */
  private refreshSpecialTimerCheckpoint(): void {
    const values: Record<string, number> = {};
    this.state.specialKeyTimers.forEach((value, key) => {
      values[key] = value;
    });
    this.specialTimerCheckpoints.push(values);
    this.specialTimerCheckpointIndex = this.specialTimerCheckpoints.length - 1;
  }

  /**
   * Gets the current state (useful for testing)
   */
  getState(): Readonly<SessionState> {
    return { ...this.state };
  }

  /**
   * Gets the current keys pressed (useful for testing)
   */
  getKeysPressed(): Readonly<KeyManageType[]> {
    return [...this.keysPressed];
  }

  /**
   * Gets the current system keys pressed (useful for testing)
   */
  getSystemKeysPressed(): Readonly<KeyManageType[]> {
    return [...this.systemKeysPressed];
  }

  /**
   * Gets UI update interval
   */
  getUiUpdateInterval(): number {
    return this.uiUpdateInterval;
  }

  /**
   * Gets timer constants (useful for testing timing calculations)
   */
  static getTimerConstants() {
    return {
      TIME_DELTA,
      TIME_UNIT,
      INCREMENT,
    };
  }
}
