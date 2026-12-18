import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  ColumnFiltersState,
  RowData,
  SortingState,
  useTable,
  ColumnVisibilityState,
} from '@tanstack/react-table';
import React, { ReactNode, useMemo, useState } from 'react';
import { Checkbox } from './checkbox';
import { dataTableFeatures } from './data-table-features';
import type { ColumnDef } from './data-table-features';
import { Button } from './button';
import { ChevronDown, Delete } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ApplicationSettingsTypes } from '@/types/settings/application-settings';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu';

interface DataTableProps<TData extends RowData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  filterCol?: string;
  optionalButtons?: React.ReactNode;
  settings: ApplicationSettingsTypes;
  forceShowCheckbox?: boolean;
  customCheckboxButton?: ReactNode;
  customCheckboxButton2?: ReactNode;
  callback?: (rows: TData[]) => void;
  callback2?: (rows: TData[]) => void;
  hiddenCols?: { [key: string]: boolean };
  limitCols?: boolean;
}

export function DataTable<TData extends RowData>({
  columns,
  data,
  filterCol,
  optionalButtons,
  forceShowCheckbox,
  customCheckboxButton,
  callback,
  settings,
  limitCols,
  hiddenCols = {},
  customCheckboxButton2,
  callback2,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>(hiddenCols);

  const pre_columns = useMemo<ColumnDef<TData>[]>(
    () => ((callback || callback2) && settings.EnableFileDeletion) || forceShowCheckbox
      ? [
          {
            id: 'select',
            header: ({ table }) => (
              <Checkbox
                checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && 'indeterminate')}
                onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                aria-label="Select all"
                role="checkbox"
              />
            ),
            cell: ({ row }) => (
              <Checkbox
                checked={row.getIsSelected()}
                onCheckedChange={(value) => row.toggleSelected(!!value)}
                aria-label="Select row"
                role="checkbox"
              />
            ),
            enableSorting: false,
            enableHiding: false,
            size: 35,
            minSize: 35,
            maxSize: 35,
          },
          ...columns,
        ]
      : columns,
    [callback, callback2, columns, forceShowCheckbox, settings.EnableFileDeletion],
  );

  const final_columns = pre_columns;

  const table = useTable({
    features: dataTableFeatures,
    data,
    columns: final_columns,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
    },
    defaultColumn: {
      size: 100,
      minSize: 1000,
      maxSize: 1000,
    },
  });

  function DynamicButton({ callback }: { callback: (rows: TData[]) => void }): ReactNode {
    if (customCheckboxButton) {
      return (
        <Button
          variant={'outline'}
          size={'sm'}
          className={cn('shadow transition-opacity opacity-0 ease-in-out pointer-events-none', {
            'flex opacity-100 pointer-events-auto': table.getFilteredSelectedRowModel().rows.length > 0,
          })}
          onClick={() => {
            const selectedRows = table.getFilteredSelectedRowModel().rows;
            if (selectedRows.length > 0) {
              callback(selectedRows.map((row) => row.original));
              table.resetRowSelection();
            }
          }}
        >
          {customCheckboxButton}
        </Button>
      );
    }

    return (
      <Button
        variant={'destructive'}
        size={'sm'}
        className={cn('shadow transition-opacity opacity-0 ease-in-out pointer-events-none', {
          'flex opacity-100 pointer-events-auto': table.getFilteredSelectedRowModel().rows.length > 0,
        })}
        onClick={() => {
          const selectedRows = table.getFilteredSelectedRowModel().rows;
          if (selectedRows.length > 0) {
            callback(selectedRows.map((row) => row.original));
            table.resetRowSelection();
          }
        }}
      >
        <Delete className="mr-2 h-4 w-4" />
        Delete
      </Button>
    );
  }

  function AlternativeDynamicButton({ callback }: { callback: (rows: TData[]) => void }): ReactNode {
    return (
      <Button
        variant={'outline'}
        size={'sm'}
        className={cn('shadow transition-opacity opacity-0 ease-in-out pointer-events-none', {
          'flex opacity-100 pointer-events-auto': table.getFilteredSelectedRowModel().rows.length > 0,
        })}
        onClick={() => {
          const selectedRows = table.getFilteredSelectedRowModel().rows;
          if (selectedRows.length > 0) {
            callback(selectedRows.map((row) => row.original));
            table.resetRowSelection();
          }
        }}
      >
        {customCheckboxButton2}
      </Button>
    );
  }

  return (
    <div className="">
      <div className="flex justify-between items-center py-4">
        {filterCol ? (
          <Input
            placeholder={`Filter by ${filterCol}`}
            id="filter-input"
            type="text"
            value={table.getColumn(filterCol)?.getFilterValue() as string}
            onChange={(event) => table.getColumn(filterCol)?.setFilterValue(event.target.value)}
            className="max-w-sm"
          />
        ) : (
          <div></div>
        )}

        <div className="flex gap-2">
          {callback && <DynamicButton callback={callback} />}

          {callback2 && <AlternativeDynamicButton callback={callback2} />}

          {optionalButtons}

          {limitCols && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="ml-auto">
                  Edit Columns Displayed <ChevronDown className="ml-2" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {table
                  .getAllColumns()
                  .filter((column) => column.getCanHide())
                  .map((column) => {
                    return (
                      <DropdownMenuCheckboxItem
                        key={column.id}
                        className="capitalize"
                        checked={column.getIsVisible()}
                        onCheckedChange={(value) => column.toggleVisibility(!!value)}
                      >
                        {column.id}
                      </DropdownMenuCheckboxItem>
                    );
                  })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                return (
                  <TableHead
                    key={header.id}
                    style={{
                      width: header.getSize(),
                    }}
                    role="checkbox"
                  >
                    {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows?.length ? (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} data-state={row.getIsSelected() && 'selected'} className="hover:bg-muted/50">
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id} style={{ width: `${cell.column.getSize()}px` }}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={final_columns.length} className="h-24 text-center">
                No results.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <DataTablePagination table={table} />
    </div>
  );
}
