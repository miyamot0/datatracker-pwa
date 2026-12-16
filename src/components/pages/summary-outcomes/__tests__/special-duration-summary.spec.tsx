import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeySet } from '@/types/keyset/core';
import type { KeyManageType } from '@/types/timing';
import type { ModifiedSessionResult } from '@/types/storage';
import { DEFAULT_APPLICATION_SETTINGS } from '@/types/settings/application-settings';
import ResultsViewerContent from '../results-viewer-content';

vi.mock('@/components/ui/back-button', () => ({ default: () => null }));
vi.mock('@/components/ui/tooltip-wrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const frequency = { KeyCode: 1, KeyName: 'F', KeyDescription: 'Frequency' };
const duration = { KeyCode: 2, KeyName: 'D', KeyDescription: 'Target' };
const scoring = { KeyCode: 3, KeyName: 'S', KeyDescription: 'Scoring' };
const special = { KeyCode: 4, KeyName: 'T', KeyDescription: 'Special' };
const keyset: KeySet = {
  id: 'keyset',
  Name: 'Keys',
  FrequencyKeys: [frequency],
  DurationKeys: [duration],
  SpecialDurationKeys: [special],
  ScorableDurationKeys: [scoring],
  DerivedKeys: [],
  createdAt: new Date(),
  lastModified: new Date(),
};
const start = new Date('2026-01-01T10:00:00Z').getTime();
function event(name: string, seconds: number, type: KeyManageType['KeyType']): KeyManageType {
  return {
    KeyName: name,
    KeyCode: 1,
    KeyDescription: name,
    KeyType: type,
    KeyScheduleRecording: 'Primary',
    TimePressed: new Date(start + seconds * 1000),
    TimeIntoSession: seconds,
  };
}
const session: ModifiedSessionResult = {
  Filename: 'session.json',
  Keyset: keyset,
  SessionSettings: {
    Session: 1,
    Condition: 'Baseline',
    Initials: 'JD',
    Therapist: 'Therapist',
    TimerOption: 'End on Timer #1',
    Role: 'Primary',
    DurationS: 120,
    KeySet: keyset.Name,
  },
  SystemKeyPresses: [20, 40, 60, 90, 100].map((time) => event('T', time, 'System')),
  FrequencyKeyPresses: [25].map((time) => event('F', time, 'Frequency')),
  DurationKeyPresses: [
    ...[10, 70, 85, 110].map((time) => event('D', time, 'Duration')),
    ...[15, 30, 50, 80].map((time) => event('S', time, 'Duration')),
  ],
  SessionStart: new Date(start).toISOString(),
  SessionEnd: new Date(start + 120_000).toISOString(),
  EndedEarly: false,
  TimerMain: 120,
  TimerOne: 60,
  TimerTwo: 0,
  TimerThree: 0,
  SpecialKeyTimers: {},
};

async function renderSummary(activeKeyset: KeySet = keyset) {
  return render(
    <ResultsViewerContent
      TimerMapping={{ value: 'End on Timer #1', label: 'Score Timer #1 Time' }}
      Results={[
        session,
        { ...session, Filename: 'reliability.json', SessionSettings: { ...session.SessionSettings, Session: 2, Role: 'Reliability' } },
      ]}
      Keyset={activeKeyset}
      Group="Group"
      Individual="Individual"
      Evaluation="Evaluation"
      ShowKeysFreq={[{ ...frequency, Visible: true, KeyType: 'Observed' }]}
      ShowKeysDuration={[...activeKeyset.DurationKeys, ...activeKeyset.ScorableDurationKeys].map((key) => ({
        ...key,
        Visible: true,
        KeyType: 'Observed' as const,
      }))}
      Settings={DEFAULT_APPLICATION_SETTINGS}
    />,
  );
}

function tableValues(table: HTMLTableElement) {
  const headers = Array.from(table.querySelectorAll('thead th'), (cell) => cell.textContent);
  const values = Array.from(table.querySelectorAll('tbody tr:first-child td'), (cell) => cell.textContent);
  return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
}

async function selectSchedule(label: string) {
  await page.getByRole('combobox').nth(1).click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

describe('duration summary for special reference periods', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:summary-test');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('displays and exports special-period overlap without duration columns in frequency results', async () => {
    const { container } = await renderSummary();
    await selectSchedule('Score Special');
    const frequencyTable = container.querySelectorAll('table')[0];
    const durationTable = container.querySelectorAll('table')[1];
    expect(tableValues(frequencyTable)).not.toHaveProperty('Scoring (Seconds)');
    expect(tableValues(frequencyTable)).not.toHaveProperty('Target (Seconds)');
    expect(tableValues(durationTable)).toMatchObject({
      'Session #': '1',
      'Target (Seconds)': '45.00',
      'Target (Percentage)': '64.29',
      'Target (Bouts)': '4',
      'Target (Avg Bout)': '11.25',
      'Scoring (Seconds)': '30.00',
    });

    await page.getByRole('button', { name: 'Download', exact: true }).nth(2).click();
    const csv = vi.mocked(URL.createObjectURL).mock.lastCall?.[0];
    if (!(csv instanceof Blob)) throw new Error('Expected CSV download');
    expect(await csv.text()).toContain('"45.00","64.29","4","11.25"');

    await page.getByRole('button', { name: 'Download', exact: true }).nth(3).click();
    const json = vi.mocked(URL.createObjectURL).mock.lastCall?.[0];
    if (!(json instanceof Blob)) throw new Error('Expected JSON download');
    const exported = JSON.parse(await json.text());
    expect(exported[0].durationKeys[0]).toMatchObject({ rawValue: 45, bouts: 4, averageBout: 11.25 });
  });

  it('scores scorable references and respects visibility and collector filters', async () => {
    const { container } = await renderSummary();
    await selectSchedule('Score by Scoring');
    const durationTable = container.querySelectorAll('table')[1];
    expect(tableValues(durationTable)).toMatchObject({
      'Target (Seconds)': '35.00',
      'Target (Percentage)': '77.78',
      'Scoring (Seconds)': '45.00',
      'Scoring (Percentage)': '100.00',
    });

    await page.getByRole('button', { name: 'Edit Keys Displayed' }).nth(1).click();
    await page.getByRole('menuitemcheckbox', { name: 'Scoring' }).click();
    expect(tableValues(durationTable)).not.toHaveProperty('Scoring (Seconds)');
    await page.getByRole('button', { name: 'Edit Keys Displayed' }).nth(1).click();
    await page.getByRole('menuitemcheckbox', { name: 'Target' }).click();
    expect(tableValues(durationTable)).not.toHaveProperty('Target (Seconds)');
    await page.getByRole('button', { name: 'Edit Keys Displayed' }).nth(1).click();
    await page.getByRole('menuitemcheckbox', { name: 'Scoring' }).click();
    expect(tableValues(durationTable)['Scoring (Seconds)']).toBe('45.00');
    await page.getByRole('combobox').nth(0).click();
    await page.getByRole('option', { name: 'Reliability Data Collector' }).click();
    expect(tableValues(durationTable)['Session #']).toBe('2');
  });

  it('renders scorable-only keysets and scores the selected key against itself', async () => {
    const { container } = await renderSummary({ ...keyset, DurationKeys: [] });
    await selectSchedule('Score by Scoring');
    expect(tableValues(container.querySelectorAll('table')[1])).toMatchObject({
      'Scoring (Seconds)': '45.00',
      'Scoring (Percentage)': '100.00',
      'Scoring (Bouts)': '2',
    });
  });
});
