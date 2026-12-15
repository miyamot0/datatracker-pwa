// @ts-nocheck
import React from 'react';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const saves = vi.hoisted(() => [] as unknown[]);
const history = vi.hoisted(() => ({ go: vi.fn() }));

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history, invalidate: vi.fn() }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ setQueryData: vi.fn() }),
  useMutation: ({ mutationFn }: any) => ({
    mutateAsync: async (payload: any) => {
      if (payload.NewOutcome) saves.push(payload.NewOutcome);
      return mutationFn === undefined ? [] : payload;
    },
  }),
}));
vi.mock('@/queries/session/mutate-session-params', () => ({ mutationSettingsParams: vi.fn() }));
vi.mock('@/queries/outcomes/mutate-session-outcomes', () => ({ mutationSettingsOutcomes: vi.fn() }));
vi.mock('@/lib/notifications', () => ({ displayConditionalNotification: vi.fn() }));
vi.mock('../../subpanels/header-component', () => ({
  default: ({ RunningState }: any) => <div data-testid="running-state">{RunningState}</div>,
}));
vi.mock('../ui-instructions', () => ({ default: () => null }));
vi.mock('../ui-key-listing', () => ({ default: () => null }));
vi.mock('../ui-counts-frequency', () => ({ default: () => null }));
vi.mock('../ui-counts-duration', () => ({ default: () => null }));

import SessionRecorderInterface from '../session-recorder-interface';

const keyset = {
  id: 'keyset',
  Name: 'Test',
  FrequencyKeys: [{ KeyName: 'F', KeyCode: 70, KeyDescription: 'Frequency' }],
  DurationKeys: [{ KeyName: 'D', KeyCode: 68, KeyDescription: 'Duration' }],
  DerivedKeys: [],
  SpecialDurationKeys: [],
  ScorableDurationKeys: [],
  createdAt: new Date(),
  lastModified: new Date(),
};

const settings = {
  Condition: 'Baseline',
  Session: 1,
  TimerOption: 'End on Primary Timer',
  Initials: 'TT',
  Role: 'Primary',
  DurationS: 600,
  KeySet: 'keyset',
  Therapist: 'Test',
};

const props = {
  Group: 'Group',
  Individual: 'Individual',
  Evaluation: 'Evaluation',
  Keyset: keyset,
  Settings: settings,
  Handle: {} as FileSystemDirectoryHandle,
  ApplicationSettings: {
    RecorderPolling: 'normal',
    TimerTwoDisplay: 'show',
    TimerThreeDisplay: 'hide',
    PostSessionBx: 'AwaitInput',
    NotificationSettings: 'ShowAll',
  },
};

describe('real recorder recovery', () => {
  beforeEach(() => {
    saves.length = 0;
    history.go.mockClear();
  });

  it('resumes continuous recording after Escape and saves a later snapshot', async () => {
    await render(<SessionRecorderInterface {...props} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('d');
    await expect.element(page.getByText('Duration', { exact: true })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await userEvent.keyboard('f');
    await new Promise((resolve) => setTimeout(resolve, 150));
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await userEvent.keyboard('f');
    await expect.element(page.getByText('Frequency', { exact: true })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    const saved = saves[0] as any;
    expect(saved.EndedEarly).toBe(true);
    expect(saved.FrequencyKeyPresses).toHaveLength(1);
    expect(saved.DurationKeyPresses).toHaveLength(2);
    expect(saved.TimerMain).toBeGreaterThan(0.1);
    expect(saved.SystemKeyPresses.filter((key: any) => key.KeyDescription === 'End of Session')).toHaveLength(1);
    expect(new Date(saved.DurationKeyPresses[1].TimePressed).toJSON()).toBe(saved.SessionEnd);
    for (const event of saved.SystemKeyPresses.slice(-2)) {
      expect(new Date(event.TimePressed).toJSON()).toBe(saved.SessionEnd);
      expect(event.TimeIntoSession).toBe(saved.TimerMain);
    }
    expect(history.go).not.toHaveBeenCalled();
  });

  it('uses the automatic completion when the open prompt is resumed', async () => {
    await render(<SessionRecorderInterface {...props} Settings={{ ...settings, DurationS: 0.3 }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(saves).toHaveLength(0);
    await page.getByRole('button', { name: 'Resume' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect((saves[0] as any).EndedEarly).toBe(false);
  });

  it('saves the earlier Escape snapshot even if the automatic limit is reached', async () => {
    await render(<SessionRecorderInterface {...props} Settings={{ ...settings, DurationS: 0.3 }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 800));
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    const saved = saves[0] as any;
    expect(saved.EndedEarly).toBe(true);
    expect(saved.TimerMain).toBeLessThan(0.3);
    expect(Date.now() - new Date(saved.SessionEnd).getTime()).toBeGreaterThan(500);
  });

  it('continues the active special timer across a resumed prompt', async () => {
    const specialKeyset = {
      ...keyset,
      SpecialDurationKeys: [{ KeyName: 'S', KeyCode: 83, KeyDescription: 'Special' }],
    };
    await render(<SessionRecorderInterface {...props} Keyset={specialKeyset} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('s');
    await new Promise((resolve) => setTimeout(resolve, 150));
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 150));
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    const saved = saves[0] as any;
    expect(saved.SpecialKeyTimers.S).toBeGreaterThan(0.2);
    expect(saved.SystemKeyPresses.filter((key: any) => key.KeyDescription === 'Start of S')).toHaveLength(1);
    expect(saved.SystemKeyPresses.filter((key: any) => key.KeyDescription === 'End of S')).toHaveLength(1);
  });
});
