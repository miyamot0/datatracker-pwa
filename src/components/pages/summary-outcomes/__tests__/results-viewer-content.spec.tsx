import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { createNewKeySet } from '@/lib/keyset';

vi.mock('@/components/ui/select', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/select')>();
  return {
    ...actual,
    Select: ({ value, onValueChange, children }: any) => (
      <div>
        <div data-testid={`select-value-${String(value)}`}>{String(value)}</div>
        {value === 'Primary' || value === 'Reliability' ? (
          <>
            <button onClick={() => onValueChange('Primary')}>Set Primary Role</button>
            <button onClick={() => onValueChange('Reliability')}>Set Reliability Role</button>
          </>
        ) : (
          <>
            <button onClick={() => onValueChange('End on Timer #1')}>Set Fixed Schedule</button>
            <button onClick={() => onValueChange('End on Primary Timer')}>Set Total Schedule</button>
            <button onClick={() => onValueChange('End on Special')}>Set Special Timer</button>
            <button onClick={() => onValueChange('Score by Special')}>Set Special Schedule</button>
            <button onClick={() => onValueChange('Unknown Value')}>Set Unknown Schedule</button>
          </>
        )}
        {children}
      </div>
    ),
    SelectTrigger: ({ children }: any) => <div>{children}</div>,
    SelectValue: ({ placeholder }: any) => <span>{placeholder}</span>,
    SelectContent: ({ children }: any) => <div>{children}</div>,
    SelectGroup: ({ children }: any) => <div>{children}</div>,
    SelectItem: ({ children, value }: any) => <div data-value={value}>{children}</div>,
  };
});

vi.mock('../views/view-frequency-results', () => ({
  default: ({ SessionTimer, Results }: any) => (
    <>
      <div data-testid="freq-view">freq:{SessionTimer}:{Results.map((r: any) => r.SessionSettings.Session).join(',')}</div>
      <span data-testid="freq-comments">{Results.map((r: any) => r.Comments).join('|')}</span>
    </>
  ),
}));

vi.mock('../views/view-duration-results', () => ({
  default: ({ SessionTimer, Results }: any) => (
    <>
      <div data-testid="dur-view">dur:{SessionTimer}:{Results.map((r: any) => r.SessionSettings.Session).join(',')}</div>
      <span data-testid="dur-comments">{Results.map((r: any) => r.Comments).join('|')}</span>
    </>
  ),
}));

import ResultsViewerContent from '../results-viewer-content';

const settings = {
  TimerTwoDisplay: 'show',
  TimerThreeDisplay: 'hide',
} as any;

const keysetWithBoth = {
  Name: 'SetA',
  FrequencyKeys: [{ KeyName: 'a', KeyDescription: 'Aggression' }],
  DurationKeys: [{ KeyName: 'd', KeyDescription: 'Duration' }],
  SpecialDurationKeys: [{ KeyName: 's', KeyDescription: 'Special' }],
  ScorableDurationKeys: [{ KeyName: 's', KeyDescription: 'Special' }],
} as any;

const baseResults = [
  { SessionSettings: { Session: 3, Role: 'Reliability' } },
  { SessionSettings: { Session: 2, Role: 'Primary' } },
  { SessionSettings: { Session: 1, Role: 'Primary' } },
] as any;

const renderPage = (props?: Partial<ComponentProps<typeof ResultsViewerContent>>) =>
  render(
    <ResultsViewerContent
      TimerMapping={{ value: 'End on Primary Timer', label: 'Score Total Time' }}
      Results={baseResults}
      Keyset={keysetWithBoth}
      Group="GroupA"
      Individual="ClientB"
      Evaluation="Eval1"
      ShowKeysFreq={[] as any}
      ShowKeysDuration={[] as any}
      Settings={settings}
      {...props}
    />,
  );

describe('ResultsViewerContent', () => {
  it('renders filters and initially shows sorted primary results in both result views', async () => {
    await renderPage();

    await expect.element(page.getByText('Filter by Data Collector:')).toBeInTheDocument();
    await expect.element(page.getByText('Score By Schedule:')).toBeInTheDocument();
    await expect.element(page.getByTestId('freq-view')).toHaveTextContent('freq:End on Primary Timer:1,2');
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent('dur:End on Primary Timer:1,2');
  });

  it('orders enabled numbered timers before Total and custom or scoring keys', async () => {
    await renderPage({ Settings: { ...settings, TimerThreeDisplay: 'show' } });

    expect(Array.from(document.querySelectorAll('[data-value]')).map((item) => item.textContent)).toEqual([
      'Primary Data Collector',
      'Reliability Data Collector',
      'Score Timer #1 Time',
      'Score Timer #2 Time',
      'Score Timer #3 Time',
      'Score Total Time',
      'Score Special',
      'Score by Special',
    ]);
  });

  it('keeps hidden numbered timers out of the ordered scoring options', async () => {
    await renderPage({ Settings: { ...settings, TimerTwoDisplay: 'hide', TimerThreeDisplay: 'show' } });

    expect(Array.from(document.querySelectorAll('[data-value]')).map((item) => item.textContent)).toEqual([
      'Primary Data Collector',
      'Reliability Data Collector',
      'Score Timer #1 Time',
      'Score Timer #3 Time',
      'Score Total Time',
      'Score Special',
      'Score by Special',
    ]);
  });

  it('changes role to reliability and filters downstream result views', async () => {
    await renderPage();

    await page.getByRole('button', { name: 'Set Reliability Role' }).click();

    await expect.element(page.getByTestId('freq-view')).toHaveTextContent('freq:End on Primary Timer:3');
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent('dur:End on Primary Timer:3');
  });

  it('changes schedule to fixed mapping option and keeps duration visible', async () => {
    await renderPage();

    await page.getByRole('button', { name: 'Set Fixed Schedule' }).click();

    await expect.element(page.getByTestId('freq-view')).toHaveTextContent('freq:End on Timer #1:1,2');
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent('dur:End on Timer #1:1,2');
  });

  it('can select Total after a numbered timer', async () => {
    await renderPage();
    await page.getByRole('button', { name: 'Set Fixed Schedule' }).click();
    await page.getByRole('button', { name: 'Set Total Schedule' }).click();
    await expect.element(page.getByTestId('freq-view')).toHaveTextContent('freq:End on Primary Timer:1,2');
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent('dur:End on Primary Timer:1,2');
  });

  it('passes matching session comments through role and schedule changes', async () => {
    await renderPage({
      Results: [
        { SessionSettings: { Session: 2, Role: 'Primary' }, Comments: 'Second' },
        { SessionSettings: { Session: 1, Role: 'Primary' }, Comments: 'First' },
        { SessionSettings: { Session: 1, Role: 'Reliability' }, Comments: 'Reliability note' },
      ] as any,
    });

    await expect.element(page.getByTestId('freq-comments')).toHaveTextContent('First|Second');
    await expect.element(page.getByTestId('dur-comments')).toHaveTextContent('First|Second');
    await page.getByRole('button', { name: 'Set Fixed Schedule' }).click();
    await expect.element(page.getByTestId('freq-comments')).toHaveTextContent('First|Second');
    await expect.element(page.getByTestId('dur-comments')).toHaveTextContent('First|Second');
    await page.getByRole('button', { name: 'Set Reliability Role' }).click();
    await expect.element(page.getByTestId('freq-comments')).toHaveTextContent('Reliability note');
    await expect.element(page.getByTestId('dur-comments')).toHaveTextContent('Reliability note');
  });

  it.each([
    ['Set Special Timer', 'End on Special'],
    ['Set Special Schedule', 'Score by Special'],
  ])('shows both result views for %s', async (button, schedule) => {
    await renderPage();

    await page.getByRole('button', { name: button }).click();

    await expect.element(page.getByTestId('freq-view')).toHaveTextContent(`freq:${schedule}:1,2`);
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent(`dur:${schedule}:1,2`);
  });

  it('shows duration results when only scorable duration keys exist', async () => {
    await renderPage({ Keyset: { ...keysetWithBoth, DurationKeys: [] } });
    await page.getByRole('button', { name: 'Set Special Schedule' }).click();
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent('dur:Score by Special:1,2');
  });

  it('ignores unknown schedule and keeps previous state', async () => {
    await renderPage();
    await page.getByRole('button', { name: 'Set Fixed Schedule' }).click();

    await page.getByRole('button', { name: 'Set Unknown Schedule' }).click();

    await expect.element(page.getByTestId('freq-view')).toHaveTextContent('freq:End on Timer #1:1,2');
    await expect.element(page.getByTestId('dur-view')).toHaveTextContent('dur:End on Timer #1:1,2');
  });

  it('hides frequency and duration views when key arrays are empty', async () => {
    await renderPage({
      Keyset: {
        ...keysetWithBoth,
        FrequencyKeys: [],
        DurationKeys: [],
        ScorableDurationKeys: [],
      } as any,
    });

    expect(await page.getByTestId('freq-view').query()).toBeNull();
    expect(await page.getByTestId('dur-view').query()).toBeNull();
  });

  it('renders controls and no views when a session has a blank keyset', async () => {
    await renderPage({
      Keyset: createNewKeySet(''),
      ShowKeysFreq: [],
      ShowKeysDuration: [],
    });

    await expect.element(page.getByText('Filter by Data Collector:')).toBeInTheDocument();
    await expect.element(page.getByText('Score By Schedule:')).toBeInTheDocument();
    expect(await page.getByTestId('freq-view').query()).toBeNull();
    expect(await page.getByTestId('dur-view').query()).toBeNull();
  });
});
