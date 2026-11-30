import type { BrowseSort, CatalogType } from '@viaucloudy/contracts';

/** Query-string parsing shared by the genre page (server component) and its client view. */
export const SORT_OPTIONS: Array<{ value: BrowseSort; label: string }> = [
  { value: 'popularity', label: 'Most popular' },
  { value: 'added', label: 'Recently added' },
  { value: 'year', label: 'Release year' },
  { value: 'title', label: 'A–Z' },
];

export const parseCatalogType = (value: string | undefined): CatalogType =>
  value === 'movies' || value === 'shows' ? value : 'all';

export const parseSort = (value: string | undefined): BrowseSort =>
  SORT_OPTIONS.some((o) => o.value === value) ? (value as BrowseSort) : 'popularity';
