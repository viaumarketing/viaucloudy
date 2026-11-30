'use client';

import { flattenPages, useAdminTitles, useDebouncedValue } from '@viaucloudy/app-core';
import type { AdminCollectionTitle } from '@viaucloudy/contracts';
import { ArrowDown, ArrowUp, Plus, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormField, IconButton, Input, Skeleton } from '@/components/ui';
import { PosterThumb } from '../admin-ui';

export type PickedTitle = Pick<AdminCollectionTitle, 'id' | 'title' | 'year' | 'type' | 'poster'>;

/** Moves item `index` by `delta` (−1 up, +1 down); out-of-range moves return the list unchanged. */
export function moveItem<T>(list: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

/**
 * Ordered title list for a collection: search the catalog and add titles, reorder with the arrow buttons
 * (keyboard friendly), remove. The order is the row order viewers see.
 */
export function TitlePicker({
  value,
  onChange,
  max = 500,
}: {
  value: PickedTitle[];
  onChange: (titles: PickedTitle[]) => void;
  max?: number;
}) {
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim(), 250);
  const results = useAdminTitles({ q: q || undefined, limit: 12 }, { enabled: q.length > 0 });
  const chosen = new Set(value.map((t) => t.id));
  const found = flattenPages(results.data);
  const [announce, setAnnounce] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  // After a move the row's DOM node may be re-inserted, and its arrow button disabled at the ends of the list:
  // keep keyboard focus on that row (on the same arrow, or the other one when it can go no further).
  const [refocus, setRefocus] = useState<{ id: string; direction: 'up' | 'down' | 'remove' } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!refocus) return;
    if (refocus.direction === 'remove') {
      // The row is gone: focus the remove button of the row that took its place, else the search field.
      const next = refocus.id ? listRef.current?.querySelector<HTMLButtonElement>(`[data-title-id="${CSS.escape(refocus.id)}"] [data-move="remove"]`) : null;
      (next ?? searchRef.current)?.focus();
      setRefocus(null);
      return;
    }
    const row = listRef.current?.querySelector<HTMLElement>(`[data-title-id="${CSS.escape(refocus.id)}"]`);
    const same = row?.querySelector<HTMLButtonElement>(`[data-move="${refocus.direction}"]`);
    const other = row?.querySelector<HTMLButtonElement>(`[data-move="${refocus.direction === 'up' ? 'down' : 'up'}"]`);
    (same && !same.disabled ? same : other)?.focus();
    setRefocus(null);
  }, [refocus, value]);

  const add = (title: PickedTitle) => {
    if (chosen.has(title.id) || value.length >= max) return;
    onChange([...value, title]);
    setAnnounce(`${title.title} added, position ${value.length + 1}`);
  };
  const move = (index: number, delta: number) => {
    const next = moveItem(value, index, delta);
    onChange(next);
    const item = value[index];
    if (item) {
      setAnnounce(`${item.title} moved to position ${next.indexOf(item) + 1}`);
      setRefocus({ id: item.id, direction: delta < 0 ? 'up' : 'down' });
    }
  };

  return (
    <div className="grid gap-4">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <FormField label="Add titles" description="Search by title, then add. Viewers see them in this order.">
        <Input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search titles"
          startAdornment={<Search aria-hidden="true" />}
          autoComplete="off"
        />
      </FormField>
      {q && (
        <div className="max-h-52 overflow-y-auto rounded-lg border border-border">
          {results.isPending ? (
            <div className="grid gap-2 p-2">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : found.length === 0 ? (
            <p className="p-4 text-center text-sm text-muted">No titles match “{q}”.</p>
          ) : (
            <ul aria-label="Search results">
              {found.map((t) => {
                const added = chosen.has(t.id);
                return (
                  <li key={t.id} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-0">
                    <PosterThumb imageKey={t.images.poster} title={t.title} size="xs" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">{t.title}</span>
                      <span className="block text-xs text-muted">
                        {t.type === 'show' ? 'TV show' : 'Movie'}
                        {t.year ? ` · ${t.year}` : ''}
                        {t.isHidden ? ' · hidden' : ''}
                      </span>
                    </span>
                    <IconButton
                      size="sm"
                      variant={added ? 'ghost' : 'secondary'}
                      label={added ? `${t.title} is already in the collection` : `Add ${t.title}`}
                      icon={<Plus aria-hidden="true" />}
                      disabled={added}
                      onClick={() => add({ id: t.id, title: t.title, year: t.year, type: t.type, poster: t.images.poster })}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <div>
        <p className="mb-2 text-sm font-medium text-fg">
          In this collection <span className="font-normal text-muted">({value.length})</span>
        </p>
        {value.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong p-4 text-center text-sm text-muted">
            No titles yet. Search above to add some.
          </p>
        ) : (
          <ol ref={listRef} className="grid grid-cols-1 gap-1.5" aria-label="Titles in this collection">
            {value.map((t, i) => (
              <li key={t.id} data-title-id={t.id} className="flex items-center gap-3 rounded-lg border border-border bg-white/[0.02] py-1.5 pr-1.5 pl-2">
                <span className="w-6 text-right text-xs text-subtle tabular-nums">{i + 1}</span>
                <PosterThumb imageKey={t.poster} title={t.title} size="xs" />
                <span className="min-w-0 flex-1 truncate text-sm text-fg">
                  {t.title}
                  {t.year ? <span className="text-muted"> ({t.year})</span> : null}
                </span>
                <IconButton
                  size="sm"
                  label={`Move ${t.title} up`}
                  icon={<ArrowUp aria-hidden="true" />}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  tooltip={false}
                  data-move="up"
                />
                <IconButton
                  size="sm"
                  label={`Move ${t.title} down`}
                  icon={<ArrowDown aria-hidden="true" />}
                  disabled={i === value.length - 1}
                  onClick={() => move(i, 1)}
                  tooltip={false}
                  data-move="down"
                />
                <IconButton
                  size="sm"
                  label={`Remove ${t.title}`}
                  icon={<X aria-hidden="true" />}
                  onClick={() => {
                    onChange(value.filter((x) => x.id !== t.id));
                    setAnnounce(`${t.title} removed`);
                    setRefocus({ id: (value[i + 1] ?? value[i - 1])?.id ?? '', direction: 'remove' });
                  }}
                  tooltip={false}
                  data-move="remove"
                />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
