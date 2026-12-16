import { KeyTiming } from '@/types/timing';
import { SavedSessionResult } from '@/lib/dtos/session-results';
import { KeySetInstance } from '@/types/keyset/core';
import { ModifiedSessionResult } from '@/types/storage';
import { ScoringStrategy } from '@/types/calculation';

type DurationSummationOptions = {
  startsActive?: boolean;
};

/**
 * Summarizes active duration and continuous bouts from toggle events.
 *
 * @param eventTimesMs - An array of timestamps (in milliseconds) when the toggle events occurred.
 * @param sessionStartMs - The timestamp (in milliseconds) representing the start of the session.
 * @param sessionEndMs - The timestamp (in milliseconds) representing the end of the session.
 * @param options - Optional configuration for how to handle edge cases, such as whether the key starts in an active state at the beginning of the session.
 * @returns
 */
function summarizeDurationFromToggleEvents(
  eventTimesMs: number[],
  sessionStartMs: number,
  sessionEndMs: number,
  options?: DurationSummationOptions,
) {
  const sortedEventTimes = [...eventTimesMs].sort((a, b) => a - b);

  let isActive = options?.startsActive ?? false;
  let cursor = sessionStartMs;
  let totalDurationSeconds = 0;
  let bouts = 0;
  let lastActiveEnd: number | undefined;

  for (const eventTime of sortedEventTimes) {
    if (eventTime < sessionStartMs) {
      // Pre-session toggles establish the state at session start.
      isActive = !isActive;
      continue;
    }

    if (eventTime > sessionEndMs) break;

    if (isActive && eventTime > cursor) {
      totalDurationSeconds += (eventTime - cursor) / 1000;
      if (lastActiveEnd !== cursor) bouts++;
      lastActiveEnd = eventTime;
    }

    isActive = !isActive;
    cursor = eventTime;
  }

  if (isActive && sessionEndMs > cursor) {
    totalDurationSeconds += (sessionEndMs - cursor) / 1000;
    if (lastActiveEnd !== cursor) bouts++;
  }

  return { duration: totalDurationSeconds, bouts };
}

function sumDurationFromToggleEvents(
  eventTimesMs: number[],
  sessionStartMs: number,
  sessionEndMs: number,
  options?: DurationSummationOptions,
) {
  return summarizeDurationFromToggleEvents(eventTimesMs, sessionStartMs, sessionEndMs, options).duration;
}

function getSessionBounds(result: SavedSessionResult): [number, number] {
  const start = new Date(result.SessionStart).getTime();
  const end = new Date(result.SessionEnd).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new Error('Cannot score session: invalid session start or end.');
  }
  return [start, end];
}

function getEventTime(time: unknown): number {
  if (!(time instanceof Date) && typeof time !== 'string' && typeof time !== 'number') {
    throw new Error('Cannot score session: invalid event timestamp.');
  }
  const timestamp = new Date(time).getTime();
  if (!Number.isFinite(timestamp)) {
    throw new Error('Cannot score session: invalid event timestamp.');
  }
  return timestamp;
}

/** Counts a key's events over the whole recorded session, independently of timer switches. */
export function countSessionFrequencyKey(result: SavedSessionResult, keyName: string): number {
  const events = result.FrequencyKeyPresses.filter((event) => event.KeyName === keyName);
  if (events.length === 0) return 0;
  const [start, end] = getSessionBounds(result);
  return events.filter((event) => {
    const time = getEventTime(event.TimePressed);
    return time >= start && time <= end;
  }).length;
}

/** Measures whole-session active time and bouts without splitting bouts at timer switches. */
export function summarizeSessionDurationKey(result: SavedSessionResult, keyName: string) {
  const events = result.DurationKeyPresses.filter((event) => event.KeyName === keyName);
  if (events.length === 0) return { Value: 0, Bouts: 0 };
  const [start, end] = getSessionBounds(result);
  const times = events.map((event) => getEventTime(event.TimePressed)).sort((a, b) => a - b);
  let active = false;
  let cursor = start;
  let bouts = 0;
  for (const time of times) {
    if (time < start) {
      active = !active;
      continue;
    }
    if (time > end) break;
    if (active && time > cursor) bouts++;
    active = !active;
    cursor = time;
  }
  if (active && end > cursor) bouts++;
  return { Value: sumDurationFromToggleEvents(times, start, end), Bouts: bouts };
}

/**
 * Calculates the total count of key presses for a specific key that occurred during the periods defined by a given schedule key. It iterates through the system key presses to identify the relevant schedule changes and then counts the number of times the specified key was pressed within those periods.
 *
 * @param SessionSettings - The session result object containing the key presses to analyze.
 * @param Schedule - The name of the schedule key that defines the periods to analyze.
 * @param Key - The key set instance representing the specific key to calculate the count for.
 * @returns An object containing the key name, description, schedule, total count of key presses, and the number of bouts (schedule changes).
 */
export function walkSessionFrequencyKey(
  SessionSettings: SavedSessionResult,
  Schedule: KeyTiming,
  Key: KeySetInstance,
  Strategy?: ScoringStrategy,
) {
  const { SystemKeyPresses, FrequencyKeyPresses, DurationKeyPresses } = SessionSettings;

  const relevantScheduleChanges = [];

  if (Strategy?.special && Strategy.schedule === 'system') {
    // Note: Querying the system (timer) events
    relevantScheduleChanges.push(...SystemKeyPresses.filter((k) => k.KeyName === Strategy.specialKeyName));
  } else if (Strategy?.special && Strategy.schedule === 'duration') {
    // Note: Querying the duration-based events
    relevantScheduleChanges.push(...DurationKeyPresses.filter((k) => k.KeyName === Strategy.specialKeyName));
  } else {
    // Normal behavior for timers
    relevantScheduleChanges.push(...SystemKeyPresses.filter((k) => k.KeyName === Schedule));
  }

  const isEven = relevantScheduleChanges.length % 2 === 0;

  let workingCount = 0;

  for (let i = 0; i < relevantScheduleChanges.length - 1; i += 2) {
    const t1 = relevantScheduleChanges[i].TimePressed;
    const t2 = relevantScheduleChanges[i + 1].TimePressed;
    const keysWithinScheduleChange = FrequencyKeyPresses.filter(
      (k) => k.KeyName === Key.KeyName && k.TimePressed > t1 && k.TimePressed <= t2,
    );
    const nEventsLogged = keysWithinScheduleChange.length;

    workingCount += nEventsLogged;
  }

  // TODO: Needs testing
  if (!isEven) {
    const t1 = relevantScheduleChanges.slice(-1)[0].TimePressed;
    const t2 = new Date(SessionSettings.SessionEnd);

    const keysWithinScheduleChange = FrequencyKeyPresses.filter(
      (k) => k.KeyName === Key.KeyName && k.TimePressed > t1 && k.TimePressed < t2,
    );
    const nEventsLogged = keysWithinScheduleChange.length;

    workingCount += nEventsLogged;
  }

  return {
    KeyName: Key.KeyName,
    KeyDescription: Key.KeyDescription,
    Schedule: Schedule,
    Value: workingCount,
    Bouts: -1,
  };
}

/**
 * Alternative duration walker that reconstructs key state at each schedule boundary.
 *
 * This is state-aware and correctly handles cases where a duration key is already
 * active when a schedule period starts.
 *
 * @param SessionSettings - The session result object containing the key presses to analyze.
 * @param Schedule - The name of the schedule key that defines the periods to analyze.
 * @param Key - The key set instance representing the specific key to calculate the duration for.
 * @param Strategy - Optional scoring strategy that may define special keys and schedules.
 * @returns An object containing the key name, description, schedule, total active duration in seconds, and the number of bouts (schedule changes).
 */
export function walkSessionDurationKeyStateAware(
  SessionSettings: SavedSessionResult,
  Schedule: KeyTiming,
  Key: KeySetInstance,
  Strategy?: ScoringStrategy,
) {
  const { SystemKeyPresses, DurationKeyPresses } = SessionSettings;

  const relevantScheduleChanges = [];

  if (Strategy?.special && Strategy.schedule === 'system') {
    relevantScheduleChanges.push(...SystemKeyPresses.filter((k) => k.KeyName === Strategy.specialKeyName));
  } else if (Strategy?.special && Strategy.schedule === 'duration') {
    relevantScheduleChanges.push(...DurationKeyPresses.filter((k) => k.KeyName === Strategy.specialKeyName));
  } else {
    relevantScheduleChanges.push(...SystemKeyPresses.filter((k) => k.KeyName === Schedule));
  }

  const sortedScheduleTimes = relevantScheduleChanges
    .map((k) => Strategy?.special ? getEventTime(k.TimePressed) : new Date(k.TimePressed).getTime())
    .sort((a, b) => a - b);

  const sessionEndMs = new Date(SessionSettings.SessionEnd).getTime();

  // Generate relevant segments of time
  const scheduleIntervals: Array<[number, number]> = [];
  let activeScheduleStart: number | null = null;

  for (const scheduleTime of sortedScheduleTimes) {
    if (activeScheduleStart === null) {
      // Note: This is essentially the start of the measurement interval
      activeScheduleStart = scheduleTime;
    } else {
      if (scheduleTime > activeScheduleStart) {
        scheduleIntervals.push([activeScheduleStart, scheduleTime]);
      }
      activeScheduleStart = null;
    }
  }

  // If schedule is left open, close at session end.
  if (activeScheduleStart !== null && sessionEndMs > activeScheduleStart) {
    scheduleIntervals.push([activeScheduleStart, sessionEndMs]);
  }

  // Get relevant durations and calculate total active time within schedule intervals
  const relevantKeyTimes = DurationKeyPresses.filter((k) => k.KeyName === Key.KeyName)
    .map((k) => Strategy?.special && relevantScheduleChanges.length > 0
      ? getEventTime(k.TimePressed)
      : new Date(k.TimePressed).getTime())
    .sort((a, b) => a - b);

  let bouts = Math.ceil(relevantKeyTimes.length / 2);

  let workingDurationSeconds = 0;

  if (Strategy?.special) {
    const sessionStartMs = relevantScheduleChanges.length > 0
      ? getSessionBounds(SessionSettings)[0]
      : new Date(SessionSettings.SessionStart).getTime();
    const mergedIntervals: Array<[number, number]> = [];
    for (const [intervalStart, intervalEnd] of scheduleIntervals) {
      const start = Math.max(intervalStart, sessionStartMs);
      const end = Math.min(intervalEnd, sessionEndMs);
      if (end <= start) continue;
      const last = mergedIntervals.at(-1);
      if (last && start <= last[1]) {
        last[1] = Math.max(last[1], end);
      } else {
        mergedIntervals.push([start, end]);
      }
    }

    bouts = 0;
    for (const [start, end] of mergedIntervals) {
      const overlap = summarizeDurationFromToggleEvents(relevantKeyTimes, start, end);
      workingDurationSeconds += overlap.duration;
      bouts += overlap.bouts;
    }
  } else {
    for (const [intervalStart, intervalEnd] of scheduleIntervals) {
      workingDurationSeconds += sumDurationFromToggleEvents(relevantKeyTimes, intervalStart, intervalEnd);
    }
  }

  return {
    KeyName: Key.KeyName,
    KeyDescription: Key.KeyDescription,
    Schedule: Schedule,
    Value: workingDurationSeconds,
    Bouts: bouts,
  };
}

/**
 * State-aware alternative for summing special key duration over the session.
 *
 * @param SessionSettings - The session result object containing the key presses to analyze.
 * @param SpecialKeyName - The name of the specific special key to calculate the duration for.
 * @param options - Optional configuration for how to handle edge cases (e.g., starts active).
 * @returns The total active duration in seconds for the specified special key.
 */
export function sumDurationSpecialKeyStateAware(
  SessionSettings: SavedSessionResult,
  SpecialKeyName: string,
  options?: DurationSummationOptions,
) {
  const eventTimesMs = SessionSettings.SystemKeyPresses.filter((k) => k.KeyName === SpecialKeyName).map((k) =>
    new Date(k.TimePressed).getTime(),
  );

  const sessionStartMs = new Date(SessionSettings.SessionStart).getTime();
  const sessionEndMs = new Date(SessionSettings.SessionEnd).getTime();

  return sumDurationFromToggleEvents(eventTimesMs, sessionStartMs, sessionEndMs, options);
}

/**
 * State-aware alternative for summing duration-based scoring key duration over the session.
 *
 * @param SessionSettings - The session result object containing the key presses to analyze.
 * @param SpecialKeyName - The name of the specific special key to calculate the duration for.
 * @param options - Optional configuration for duration summation, such as whether the key starts active.
 * @returns The total active duration in seconds for the specified special key within the defined schedule periods.
 */
export function sumDurationScoringKeyStateAware(
  SessionSettings: SavedSessionResult,
  SpecialKeyName: string,
  options?: DurationSummationOptions,
) {
  const eventTimesMs = SessionSettings.DurationKeyPresses.filter((k) => k.KeyName === SpecialKeyName).map((k) =>
    new Date(k.TimePressed).getTime(),
  );

  const sessionStartMs = new Date(SessionSettings.SessionStart).getTime();
  const sessionEndMs = new Date(SessionSettings.SessionEnd).getTime();

  return sumDurationFromToggleEvents(eventTimesMs, sessionStartMs, sessionEndMs, options);
}

/**
 * Combines and sorts all key presses (Frequency, Duration, System) for a session by their TimeIntoSession property.
 *
 * @param relevantSession The session result object containing the key presses to combine and sort.
 * @returns An array of key presses sorted by TimeIntoSession, which can be used for plotting session outcomes in chronological order.
 */
export function combineAndSortKeyPresses(relevantSession: ModifiedSessionResult) {
  return [
    ...relevantSession.FrequencyKeyPresses,
    ...relevantSession.DurationKeyPresses,
    ...relevantSession.SystemKeyPresses,
  ].sort((a, b) => a.TimeIntoSession - b.TimeIntoSession);
}
