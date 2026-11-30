'use client';

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Skeleton } from './skeleton';

export type SortDirection = 'asc' | 'desc';
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  /** Cell content (defaults to `String(row[id])`). */
  cell?: (row: T) => ReactNode;
  /** Makes the header a sort button. Client-side sorting uses `sortValue`; server-side passes `onSortChange`. */
  sortable?: boolean;
  sortValue?: (row: T) => string | number | Date | null | undefined;
  align?: 'left' | 'right' | 'center';
  /** Tailwind width / visibility classes for the column, e.g. `w-32 hidden md:table-cell`. */
  className?: string;
  /** Row header cell (`<th scope="row">`) — use for the primary column. */
  rowHeader?: boolean;
}

export interface DataTableProps<T> {
  columns: ReadonlyArray<DataTableColumn<T>>;
  data: ReadonlyArray<T>;
  rowKey: (row: T) => string;
  /** Accessible table name. */
  caption: string;
  /** Show the caption visually (default: screen readers only). */
  showCaption?: boolean;
  /** Controlled sort. With `onSortChange` and no `sortValue`s, sorting is left to the server. */
  sort?: SortState | null;
  defaultSort?: SortState | null;
  onSortChange?: (sort: SortState) => void;
  loading?: boolean;
  /** Rendered in place of the body when `data` is empty and not loading. */
  empty?: ReactNode;
  className?: string;
}

const ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

function compare(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** Admin data table: semantic <table>, sortable headers with `aria-sort`, loading skeleton and empty state. */
export function DataTable<T>({
  columns,
  data,
  rowKey,
  caption,
  showCaption,
  sort: controlledSort,
  defaultSort = null,
  onSortChange,
  loading,
  empty,
  className,
}: DataTableProps<T>) {
  const [innerSort, setInnerSort] = useState<SortState | null>(defaultSort);
  const sort = controlledSort !== undefined ? controlledSort : innerSort;

  const rows = useMemo(() => {
    const column = sort && columns.find((c) => c.id === sort.columnId);
    if (!sort || !column?.sortValue) return data;
    const factor = sort.direction === 'asc' ? 1 : -1;
    const value = column.sortValue;
    return [...data].sort((a, b) => factor * compare(value(a), value(b)));
  }, [data, columns, sort]);

  const toggleSort = (columnId: string) => {
    const next: SortState =
      sort?.columnId === columnId
        ? { columnId, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
        : { columnId, direction: 'asc' };
    if (controlledSort === undefined) setInnerSort(next);
    onSortChange?.(next);
  };

  return (
    // `relative`: absolutely positioned content (sr-only labels in wide columns) stays inside the scroll box
    // instead of widening the page on phones.
    <div className={cn('relative w-full overflow-x-auto rounded-xl border border-border bg-surface', className)}>
      <table className="w-full border-collapse text-sm" aria-busy={loading || undefined}>
        <caption className={cn(showCaption ? 'px-4 pt-4 text-left font-semibold text-fg' : 'sr-only')}>
          {caption}
        </caption>
        <thead>
          <tr className="border-b border-border">
            {columns.map((column) => {
              const active = sort?.columnId === column.id;
              const ariaSort = active
                ? sort.direction === 'asc'
                  ? 'ascending'
                  : 'descending'
                : column.sortable
                  ? 'none'
                  : undefined;
              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={ariaSort}
                  className={cn(
                    'h-11 px-4 text-xs font-semibold tracking-wide whitespace-nowrap text-subtle uppercase',
                    ALIGN[column.align ?? 'left'],
                    column.className,
                  )}
                >
                  {column.sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(column.id)}
                      className={cn(
                        'focus-ring -mx-1.5 inline-flex items-center gap-1.5 rounded px-1.5 py-1 uppercase hover:text-fg',
                        active && 'text-fg',
                      )}
                    >
                      {column.header}
                      {active ? (
                        sort.direction === 'asc' ? (
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        )
                      ) : (
                        <ArrowUpDown className="size-3.5 opacity-50" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0
            ? Array.from({ length: 5 }, (_, i) => (
                <tr key={`skeleton-${i}`} className="border-b border-border last:border-0">
                  {columns.map((column) => (
                    <td key={column.id} className={cn('px-4 py-3.5', column.className)}>
                      <Skeleton className="h-4 w-full max-w-40" />
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className="border-b border-border transition-colors last:border-0 hover:bg-white/[0.03]"
                >
                  {columns.map((column) => {
                    const content = column.cell
                      ? column.cell(row)
                      : String((row as Record<string, unknown>)[column.id] ?? '');
                    const cellClass = cn(
                      'px-4 py-3 text-fg',
                      ALIGN[column.align ?? 'left'],
                      column.className,
                    );
                    return column.rowHeader ? (
                      <th key={column.id} scope="row" className={cn(cellClass, 'font-medium')}>
                        {content}
                      </th>
                    ) : (
                      <td key={column.id} className={cellClass}>
                        {content}
                      </td>
                    );
                  })}
                </tr>
              ))}
          {!loading && rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-sm text-muted">
                {empty ?? 'Nothing to show yet.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
