import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { BaseChart } from '../base-chart';
import type { SavedSessionResult } from '@/lib/dtos/session-results';
import type { KeySet } from '@/types/keyset/core';
import type { KeyManageType } from '@/types/timing';
import { SessionTerminationOptions } from '@/types/terminations';
import { DEFAULT_APPLICATION_SETTINGS } from '@/types/settings/application-settings';
import RateFigureVisualization from '../../../rate/rate-figure';
import ProportionFigureVisualization from '../../../proportion/proportion-figure';
import { VisualsResultsPage } from '../visuals-results-page';

const chart = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../base-chart', () => ({
  BaseChart: (props: ComponentProps<typeof BaseChart>) => {
    chart(props);
    return <div />;
  },
}));

const frequency = { KeyCode: 1, KeyName: 'frequency', KeyDescription: 'Frequency' };
const duration = { KeyCode: 2, KeyName: 'duration', KeyDescription: 'Duration' };
const keyset: KeySet = {
  id: 'keyset',
  Name: 'Keys',
  FrequencyKeys: [frequency],
  DurationKeys: [duration],
  DerivedKeys: [],
  SpecialDurationKeys: [],
  ScorableDurationKeys: [],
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
const session: SavedSessionResult = {
  Keyset: keyset,
  SessionSettings: {
    Session: 1,
    Condition: 'Baseline',
    Initials: 'JD',
    Therapist: 'Therapist',
    TimerOption: SessionTerminationOptions.Timer1,
    Role: 'Primary',
    DurationS: 120,
    KeySet: keyset.Name,
  },
  SystemKeyPresses: [event('Primary', 0, 'System'), event('Primary', 60, 'System')],
  FrequencyKeyPresses: [10, 90, 100].map((time) => event('frequency', time, 'Frequency')),
  DurationKeyPresses: [30, 90, 100].map((time) => event('duration', time, 'Duration')),
  SessionStart: new Date(start).toISOString(),
  SessionEnd: new Date(start + 120_000).toISOString(),
  EndedEarly: false,
  TimerMain: 120,
  TimerOne: 60,
  TimerTwo: 0,
  TimerThree: 0,
  SpecialKeyTimers: {},
};
const props = {
  Group: 'Group',
  Individual: 'Individual',
  Evaluation: 'Evaluation',
  FilteredSessions: [session],
  ScheduleOption: SessionTerminationOptions.TimerMain,
  DynamicKeySet: keyset,
  KeySetFull: [
    { KeyDescription: 'Frequency', Visible: true },
    { KeyDescription: 'Duration', Visible: true },
  ],
  FigureTextSize: 'base' as const,
  ConnectSpans: false,
  MinX: 1,
  MaxX: 2,
  divRef: { current: null },
};

describe('Total scoring in figures', () => {
  it('passes the calculated whole-session rate to the rate chart', async () => {
    chart.mockClear();
    await render(<RateFigureVisualization {...props} />);
    expect(chart.mock.lastCall?.[0].preparedData[0].Frequency).toBe(1.5);
  });

  it('passes the calculated whole-session proportion to the proportion chart', async () => {
    chart.mockClear();
    await render(<ProportionFigureVisualization {...props} />);
    expect(chart.mock.lastCall?.[0].preparedData[0].Duration).toBeCloseTo(80 / 120 * 100);
  });

  it('passes scorable-only target data for a special reference to the proportion chart', async () => {
    chart.mockClear();
    const scorable = { KeyCode: 3, KeyName: 'scoring', KeyDescription: 'Scoring' };
    const special = { KeyCode: 4, KeyName: 'special', KeyDescription: 'Special' };
    const specialKeyset: KeySet = {
      ...keyset,
      DurationKeys: [],
      ScorableDurationKeys: [scorable],
      SpecialDurationKeys: [special],
    };
    const specialSession: SavedSessionResult = {
      ...session,
      Keyset: specialKeyset,
      SystemKeyPresses: [20, 40, 60, 90].map((time) => event('special', time, 'System')),
      DurationKeyPresses: [10, 70].map((time) => event('scoring', time, 'Duration')),
    };
    await render(
      <ProportionFigureVisualization
        {...props}
        FilteredSessions={[specialSession]}
        DynamicKeySet={specialKeyset}
        ScheduleOption="End on Special"
      />,
    );
    expect(chart.mock.lastCall?.[0].preparedData[0]).toMatchObject({
      Scoring: 60,
      'Scoring-Bouts': 2,
      'Scoring-Bout-Ave': 15,
    });
  });

  it.each([
    ['Rate', 'rate', RateFigureVisualization, 'Frequency', 1.5],
    ['Duration', 'proportion', ProportionFigureVisualization, 'Duration', 80 / 120 * 100],
  ] as const)('updates and saves the %s figure when Total is selected', async (scope, plot, Figure, key, expected) => {
    localStorage.clear();
    chart.mockClear();
    await render(
      <VisualsResultsPage
        Group={props.Group}
        Individual={props.Individual}
        Evaluation={props.Evaluation}
        Handle={{} as FileSystemDirectoryHandle}
        Conditions={['Baseline']}
        ResultsFiltered={[session]}
        DynamicKeySet={keyset}
        TimerMapping={{ value: SessionTerminationOptions.Timer1, label: 'Score Timer #1 Time' }}
        ShowKeys={[{ ...frequency, Visible: true, KeyType: 'Observed' }]}
        MinX={1}
        MaxX={2}
        Settings={DEFAULT_APPLICATION_SETTINGS}
        config={{
          page: plot,
          plot: plot === 'rate' ? 'Rate' : 'Proportion',
          prefsType: scope,
          title: 'Figure',
          includeScoringInSchedule: plot === 'rate',
          Figure,
        }}
        actions={null}
        description={null}
      />,
    );
    await page.getByRole('combobox').click();
    await page.getByRole('option', { name: 'Score Total Time' }).click();
    await expect.poll(() => chart.mock.lastCall?.[0].preparedData[0][key]).toBeCloseTo(expected);
    await expect.poll(() => JSON.parse(localStorage.getItem(`Group_Individual_Evaluation_${scope}`) ?? '{}').Schedule)
      .toBe(SessionTerminationOptions.TimerMain);
  });
});
