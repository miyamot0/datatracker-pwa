import { describe, expect, it } from 'vitest';
import { filteredSessionScoringOptions } from '../schedules';
import { DEFAULT_APPLICATION_SETTINGS } from '../settings/application-settings';
import type { KeySet } from '../keyset/core';

const keyset: KeySet = {
  id: 'keyset',
  Name: 'Test',
  FrequencyKeys: [],
  DurationKeys: [],
  DerivedKeys: [],
  SpecialDurationKeys: [{ KeyName: 'custom', KeyDescription: 'Custom', KeyCode: 1 }],
  ScorableDurationKeys: [{ KeyName: 'scored', KeyDescription: 'Scored', KeyCode: 2 }],
  createdAt: new Date(),
  lastModified: new Date(),
};

describe('figure scoring options', () => {
  it('orders enabled timers before Total and custom or scored keys', () => {
    const settings = { ...DEFAULT_APPLICATION_SETTINGS, TimerTwoDisplay: 'show' as const, TimerThreeDisplay: 'show' as const };
    expect(filteredSessionScoringOptions(settings, keyset, false, true, true).map((option) => option.label))
      .toEqual(['Score Timer #1 Time', 'Score Timer #2 Time', 'Score Timer #3 Time', 'Score Total Time', 'Score Custom', 'Score by Scored']);
  });

  it('omits hidden timers and preserves the proportion page scoring-key restriction', () => {
    const settings = { ...DEFAULT_APPLICATION_SETTINGS, TimerTwoDisplay: 'hide' as const, TimerThreeDisplay: 'hide' as const };
    expect(filteredSessionScoringOptions(settings, keyset, false, false, true).map((option) => option.label))
      .toEqual(['Score Timer #1 Time', 'Score Total Time', 'Score Custom']);
    expect(filteredSessionScoringOptions(settings, keyset, false, false)[0].label).toBe('Score Total Time');
  });
});
