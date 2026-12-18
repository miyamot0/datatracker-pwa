import { DataTableColumnHeader } from '@/components/ui/data-table-column-header';
import type { ColumnDef } from '@/components/ui/data-table-features';
import { DataTable } from '@/components/ui/data-table-common';
import { ApplicationSettingsTypes } from '@/types/settings/application-settings';
import { ExpandedSavedSessionResult } from '@/lib/dtos/session-results';
import { KeyManageType } from '@/types/timing';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type Props = {
  Session: ExpandedSavedSessionResult | undefined;
  Settings: ApplicationSettingsTypes;
};

export default function SessionKeyList({ Session, Settings }: Props) {
  if (!Session) return <></>;

  return <SessionKeyTable key={Session.Filename} Session={Session} Settings={Settings} />;
}

function keyId(type: 'Frequency' | 'Duration', key: Pick<KeyManageType, 'KeyCode' | 'KeyDescription'>) {
  return JSON.stringify([type, key.KeyCode, key.KeyDescription]);
}

function SessionKeyTable({ Session, Settings }: { Session: ExpandedSavedSessionResult; Settings: ApplicationSettingsTypes }) {
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());
  const selectableKeys = [
    ...Session.Keyset.FrequencyKeys.map((key) => ({ ...key, type: 'Frequency' as const })),
    ...Session.Keyset.DurationKeys.map((key) => ({ ...key, type: 'Duration' as const })),
  ];
  const selectableIds = new Set(selectableKeys.map((key) => keyId(key.type, key)));

  const columns: ColumnDef<KeyManageType>[] = [
    {
      accessorKey: 'Event',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Recorded Event" />,
      cell: ({ row }) => <div>{`${row.original.KeyDescription}`}</div>,
    },
    {
      accessorKey: 'Key Code',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Key Pressed" />,
      cell: ({ row }) => <div>{`${row.original.KeyName}`}</div>,
    },
    {
      accessorKey: 'Timer',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Timer/Schedule" />,
      cell: ({ row }) => <div>{row.original.KeyScheduleRecording}</div>,
    },
    {
      id: 'Key Type',
      accessorKey: 'KeyType',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Key Type" />,
      cell: ({ row }) => <div>{row.original.KeyType}</div>,
    },
    {
      id: 'Time Pressed',
      accessorKey: 'TimePressed',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Time Pressed" />,
      cell: ({ row }) => <div>{new Date(row.original.TimePressed).toLocaleTimeString()}</div>,
    },
    {
      id: 'Time Into Session (sec)',
      accessorKey: 'TimeIntoSession',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Time Into Session (sec)" />,
      cell: ({ row }) => <div>{`${row.original.TimeIntoSession.toFixed(3)}`}</div>,
    },
    {
      id: 'Time Into Session (min)',
      accessorKey: 'TimeIntoSession',
      header: ({ column }) => <DataTableColumnHeader column={column} title="Time Into Session (min)" />,
      cell: ({ row }) => <div>{`${(row.original.TimeIntoSession / 60).toFixed(3)} min`}</div>,
    },
  ];

  return (
    <>
      <DataTable
        settings={Settings}
        columns={columns}
        limitCols
        hiddenCols={{ 'Time Into Session (min)': true }}
        optionalButtons={
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Edit Table Keys Displayed</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
              <DropdownMenuLabel>Toggle Table Keys</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {selectableKeys.map((key) => {
                const id = keyId(key.type, key);
                return (
                  <DropdownMenuCheckboxItem
                    key={id}
                    checked={!hiddenKeys.has(id)}
                    onCheckedChange={(checked) => {
                      setHiddenKeys((previous) => {
                        const next = new Set(previous);
                        if (checked) next.delete(id);
                        else next.add(id);
                        return next;
                      });
                    }}
                  >
                    {key.type}: {key.KeyDescription} ({key.KeyName})
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        }
        data={Session.PlottedKeys.filter(
          (key) =>
            (key.KeyType !== 'Frequency' && key.KeyType !== 'Duration') ||
            !selectableIds.has(keyId(key.KeyType, key)) ||
            !hiddenKeys.has(keyId(key.KeyType, key)),
        ).sort((a, b) => a.TimeIntoSession - b.TimeIntoSession)}
      />
    </>
  );
}
