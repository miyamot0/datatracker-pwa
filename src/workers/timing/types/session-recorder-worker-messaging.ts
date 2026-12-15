import { KeyManageType, TimerSetting } from '@/types/timing';
import { SavedSettings } from '@/lib/dtos/session-settings';
import { KeySet } from '@/types/keyset/core';
import { SessionRecorderPolling } from '@/types/settings/performance-settings';

/**
 * Typing for worker messaging (Main --> Worker)
 */
export interface WorkerMessage {
  type:
    | 'INIT'
    | 'START_SESSION'
    | 'STOP_SESSION'
    | 'CONFIRM_AUTO_END'
    | 'REQUEST_END_SNAPSHOT'
    | 'SWITCH_TIMER'
    | 'SWITCH_SPECIAL_KEY'
    | 'PROCESS_KEY'
    | 'DELETE_LAST_KEY'
    | 'SETUP_CHANNEL';
  payload?: {
    settings?: SavedSettings;
    keyset?: KeySet;
    uiPollingInterval?: SessionRecorderPolling;
    reason?: 'Completed' | 'Cancelled';
    /** Input or snapshot time in epoch milliseconds, shared across window and worker clocks. */
    timestamp?: number;
    timer?: 'Primary' | 'Secondary' | 'Tertiary';
    specialKeyName?: string;
    keyName?: string;
    keyCode?: number;
  };
  ports?: MessagePort[];
}

/**
 * Typing for worker messaging (Worker --> Main)
 */
export interface WorkerResponse {
  type:
    | 'TIMER_UPDATE'
    | 'KEY_PROCESSED'
    | 'SESSION_ENDED'
    | 'SESSION_END_SNAPSHOT'
    | 'SESSION_END_SNAPSHOT_ERROR'
    | 'AUTO_END_PENDING'
    | 'SYSTEM_EVENT'
    | 'KEY_DELETED'
    | 'HIGH_FREQ_UPDATE';
  payload?: {
    // Timer update payload
    total?: number;
    first?: number;
    second?: number;
    third?: number;
    active?: number;
    activeTimer?: TimerSetting;
    specialKeyTimers?: Record<string, number>;
    activeSpecialKey?: string | null;

    // Key processed payload
    key?: KeyManageType;
    totalKeys?: number;

    // Key deleted payload
    deletedKey?: KeyManageType;

    // System event payload
    events?: KeyManageType[];
    isRunning?: boolean;

    // Session ended payload
    reason?: 'Completed' | 'Cancelled';
    keysPressed?: KeyManageType[];
    systemKeysPressed?: KeyManageType[];
    timers?: {
      total: number;
      first: number;
      second: number;
      third: number;
    };
    startTime?: string | null;
    endTime?: string;
    errorCode?: 'SNAPSHOT_UNAVAILABLE';
    errorMessage?: string;
  };
  timestamp?: number;
}
