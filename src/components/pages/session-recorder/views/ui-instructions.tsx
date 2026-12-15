import { SavedSettings } from '@/lib/dtos/session-settings';
import { PaddedRow } from './padded-row';
import { KeySetInstance } from '@/types/keyset/core';
import { ApplicationSettingsTypes } from '@/types/settings/application-settings';

type Props = {
  Evaluation: string;
  Settings: SavedSettings;
  KeySetSpecialKeys: KeySetInstance[];
  AppSettings: ApplicationSettingsTypes;
};

export default function SessionRecorderInstructions({ Evaluation, Settings, KeySetSpecialKeys, AppSettings }: Props) {
  return (
    <div className="w-full flex flex-col gap-2 border rounded shadow-xl bg-card">
      <div className="w-full text-center justify-center pt-2 text-sm font-bold">Session Parameters</div>
      <hr />
      <PaddedRow label="Evaluation Name:" value={Evaluation} />
      <PaddedRow label="Condition Name:" value={Settings.Condition} />
      <PaddedRow label="Data Collector:" value={Settings.Initials} />
      <PaddedRow label="Session Therapist:" value={Settings.Therapist} />

      <hr />
      <div className="flex flex-col gap-2 mb-2">
        <p className="w-full text-center text-sm font-bold">Instructions</p>
        <hr />

        <PaddedRow label="Enter:" value="Begins the session recording" />
        <PaddedRow label="Backspace:" value="Remove the last key entered" />
        <PaddedRow label="Escape:" value="Review whether to end the session" />
        <PaddedRow label="Z:" value="Switch to Timer #1" />

        {AppSettings.TimerTwoDisplay === 'show' && <PaddedRow label="X:" value="Switch to Timer #2" />}

        {AppSettings.TimerThreeDisplay === 'show' && <PaddedRow label="C:" value="Switch to Timer #3" />}

        {KeySetSpecialKeys.map((key) => (
          <PaddedRow key={key.KeyName} label={`${key.KeyName}:`} value={`Switch to ${key.KeyDescription}`} />
        ))}
      </div>
    </div>
  );
}
