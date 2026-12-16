import { KeySet } from './keyset/core';
import { ApplicationSettingsTypes } from './settings/application-settings';
import { SessionTerminationOptions } from './terminations';

export const DEFAULT_TIMER_SCORING_OPTION = {
  value: SessionTerminationOptions.Timer1,
  label: 'Score Timer #1 Time',
};

/**
 * This constant defines the available options for mapping session termination criteria in the application. Each option consists of a `value`, which corresponds to a specific session termination condition defined in the `SessionTerminationOptions` enum, and a `label`, which is a human-readable string that can be displayed in the user interface (e.g., in a dropdown menu) to allow users to select how they want to score or evaluate session outcomes based on different timing criteria. This structure facilitates both type safety and user-friendly interaction when configuring session evaluation settings in the application.
 */
export const ScheduleMappingOptions = [
  {
    value: SessionTerminationOptions.TimerMain,
    label: 'Score Total Time',
  },
  DEFAULT_TIMER_SCORING_OPTION,
  {
    value: SessionTerminationOptions.Timer2,
    label: 'Score Timer #2 Time',
  },
  {
    value: SessionTerminationOptions.Timer3,
    label: 'Score Timer #3 Time',
  },
];

/**
 * Type for schedule mapping options, derived from the ScheduleMappingOptions constant. This type ensures that any variable of this type can only take on one of the specified values defined in the `ScheduleMappingOptions` array, providing type safety and preventing invalid assignments when configuring session evaluation settings in the application.
 */
export type ScheduleMappingOptionsType = (typeof ScheduleMappingOptions)[number];

export type ScoringOptionsMapType = {
  value: string;
  label: string;
};

export function filteredSessionScoringOptions(
  appSettings: ApplicationSettingsTypes,
  keySet: KeySet,
  filterMain = false,
  includeScoring = false,
  totalAfterTimers = false,
): ScoringOptionsMapType[] {
  const options = Object.values(ScheduleMappingOptions);

  const scoringOptions = options.filter((option) => {
    if (filterMain && option.value === SessionTerminationOptions.TimerMain) {
      return false;
    }

    if (option.value === SessionTerminationOptions.Timer2 && appSettings.TimerTwoDisplay !== 'show') {
      return false;
    }
    if (option.value === SessionTerminationOptions.Timer3 && appSettings.TimerThreeDisplay !== 'show') {
      return false;
    }

    return true;
  });

  if (totalAfterTimers) {
    const totalIndex = scoringOptions.findIndex((option) => option.value === SessionTerminationOptions.TimerMain);
    if (totalIndex !== -1) {
      const [total] = scoringOptions.splice(totalIndex, 1);
      scoringOptions.push(total);
    }
  }

  const specialKeyScoringOptions = keySet.SpecialDurationKeys.map((key) => ({
    value: `End on ${key.KeyDescription}`,
    label: `Score ${key.KeyDescription}`,
  }));

  if (includeScoring) {
    const scorableKeyScoringOptions = keySet.ScorableDurationKeys.map((key) => ({
      value: `Score by ${key.KeyDescription}`,
      label: `Score by ${key.KeyDescription}`,
    }));

    return [...scoringOptions, ...specialKeyScoringOptions, ...scorableKeyScoringOptions];
  }

  return [...scoringOptions, ...specialKeyScoringOptions];
}
