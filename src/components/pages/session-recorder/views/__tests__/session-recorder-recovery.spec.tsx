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
import { parseSavedSessionResult } from '@/lib/dtos/session-results';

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
    SessionCommentMode: 'ended_early',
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

  it('saves an early comment with the selected snapshot', async () => {
    await render(<SessionRecorderInterface {...props} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Early observation');
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toMatchObject({ EndedEarly: true, Comments: 'Early observation' });
    expect(parseSavedSessionResult(saves[0])?.Comments).toBe('Early observation');
  });

  it('never shows or saves a recorder comment in never mode', async () => {
    await render(<SessionRecorderInterface {...props} ApplicationSettings={{ ...props.ApplicationSettings, SessionCommentMode: 'never' }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Comment (optional)' })).not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect((saves[0] as any).Comments).toBeUndefined();
  });

  it('waits for confirmation after automatic completion in always mode and accepts a blank comment', async () => {
    await render(<SessionRecorderInterface {...props} Settings={{ ...settings, DurationS: 0.3 }}
      ApplicationSettings={{ ...props.ApplicationSettings, SessionCommentMode: 'always' }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByRole('dialog', { name: 'Session Completed' })).toBeVisible();
    expect(saves).toHaveLength(0);
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('dialog', { name: 'Session Completed' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    const overlay = document.querySelector<HTMLElement>('[data-state="open"].fixed.inset-0');
    expect(overlay).not.toBeNull();
    Object.assign(overlay!.style, { position: 'fixed', inset: '0' });
    await page.elementLocator(overlay!).click({ position: { x: 5, y: 5 } });
    await expect.element(page.getByRole('dialog', { name: 'Session Completed' })).toBeVisible();
    overlay!.removeAttribute('style');
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toMatchObject({ EndedEarly: false });
    expect((saves[0] as any).Comments).toBeUndefined();
    expect(history.go).not.toHaveBeenCalled();
  });

  it('saves an early comment in always mode without a second prompt', async () => {
    await render(<SessionRecorderInterface {...props}
      ApplicationSettings={{ ...props.ApplicationSettings, SessionCommentMode: 'always' }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Early note');
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toMatchObject({ EndedEarly: true, Comments: 'Early note' });
    await expect.element(page.getByRole('dialog', { name: 'Session Completed' })).not.toBeInTheDocument();
  });

  it('carries an early draft to the completed-session prompt in always mode', async () => {
    await render(<SessionRecorderInterface {...props} Settings={{ ...settings, DurationS: 0.5 }}
      ApplicationSettings={{ ...props.ApplicationSettings, SessionCommentMode: 'always' }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Carry this note');
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(saves).toHaveLength(0);
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect.element(page.getByRole('dialog', { name: 'Session Completed' })).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Comment (optional)' })).toHaveValue('Carry this note');
    await page.getByRole('button', { name: 'Save Results' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toMatchObject({ EndedEarly: false, Comments: 'Carry this note' });
  });

  it('does not save an early draft when ended_early resolves to a completed result', async () => {
    await render(<SessionRecorderInterface {...props} Settings={{ ...settings, DurationS: 0.5 }} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Early draft');
    await new Promise((resolve) => setTimeout(resolve, 800));
    await page.getByRole('button', { name: 'Resume' }).click();
    await vi.waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toMatchObject({ EndedEarly: false });
    expect((saves[0] as any).Comments).toBeUndefined();
  });

  it('clears a draft when the user resumes and never saves discarded comments', async () => {
    await render(<SessionRecorderInterface {...props} />);
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByTestId('running-state')).toHaveTextContent('Started');
    await userEvent.keyboard('{Escape}');
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Abandoned draft');
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByRole('textbox', { name: 'Comment (optional)' })).toHaveValue('');
    await page.getByRole('textbox', { name: 'Comment (optional)' }).fill('Discarded draft');
    await page.getByRole('button', { name: 'Discard' }).click();
    await vi.waitFor(() => expect(history.go).toHaveBeenCalledWith(-1));
    expect(saves).toHaveLength(0);
  });
});
