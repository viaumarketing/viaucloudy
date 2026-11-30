import type { AdminTitleFilters } from '@viaucloudy/app-core';
import type { AdminTitleSort, TitleType } from '@viaucloudy/contracts';

/** The status filter of the titles table: a metadata status, or the hidden flag. */
export const TITLE_STATUS_FILTERS = ['matched', 'unmatched', 'failed', 'pending', 'locked', 'hidden'] as const;
export type TitleStatusFilter = (typeof TITLE_STATUS_FILTERS)[number];

export interface TitleFilterState {
  q: string;
  libraryId: string | null;
  type: TitleType | null;
  status: TitleStatusFilter | null;
  sort: AdminTitleSort;
}

const SORTS: readonly AdminTitleSort[] = ['title', 'added', 'updated'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | null =>
  value !== null && (values as readonly string[]).includes(value) ? (value as T) : null;

/** `?q=&library=&type=&status=&sort=` → filter state (unknown values are dropped). */
export function parseTitleFilters(params: URLSearchParams): TitleFilterState {
  const library = params.get('libraryId') ?? params.get('library');
  return {
    q: (params.get('q') ?? '').slice(0, 200),
    libraryId: library && UUID.test(library) ? library : null,
    type: oneOf<TitleType>(['movie', 'show'], params.get('type')),
    status: oneOf(TITLE_STATUS_FILTERS, params.get('status')),
    sort: oneOf(SORTS, params.get('sort')) ?? 'title',
  };
}

/** Filter state → query string for the address bar (defaults omitted). */
export function titleFiltersToQuery(state: TitleFilterState): string {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set('q', state.q.trim());
  if (state.libraryId) params.set('libraryId', state.libraryId);
  if (state.type) params.set('type', state.type);
  if (state.status) params.set('status', state.status);
  if (state.sort !== 'title') params.set('sort', state.sort);
  return params.toString();
}

/** Filter state → GET /admin/titles options (`hidden` is a flag of its own in the API). */
export function titleFiltersToApi(state: TitleFilterState, q = state.q): AdminTitleFilters {
  const filters: AdminTitleFilters = { sort: state.sort, limit: 50 };
  if (q.trim()) filters.q = q.trim();
  if (state.libraryId) filters.libraryId = state.libraryId;
  if (state.type) filters.type = state.type;
  if (state.status === 'hidden') filters.hidden = true;
  else if (state.status) filters.status = state.status;
  return filters;
}

export const hasActiveTitleFilters = (state: TitleFilterState): boolean =>
  !!(state.q.trim() || state.libraryId || state.type || state.status);
