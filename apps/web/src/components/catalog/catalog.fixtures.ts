import type { Row, RowItem, TitleCard, TitleDetail } from '@viaucloudy/contracts';

// Fictional catalog data for the catalog component tests.

/** A deterministic UUID-shaped id (`00000000-0000-4000-8000-00000000000n`). */
export const titleId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export function makeCard(n: number, overrides: Partial<RowItem> = {}): RowItem {
  return {
    id: titleId(n),
    type: 'movie',
    title: `Test Title ${n}`,
    year: 2020,
    maturityLevel: 13,
    contentRating: 'PG-13',
    runtimeMinutes: 101,
    seasonCount: null,
    genres: ['Drama', 'Mystery'],
    images: { poster: `poster_${n}`, backdrop: `backdrop_${n}`, thumb: `thumb_${n}`, logo: null },
    badge: null,
    addedAt: '2026-01-01T00:00:00.000Z',
    userState: { inMyList: false, rating: null, progress: null },
    ...overrides,
  };
}

export const makeCards = (from: number, count: number, overrides: Partial<RowItem> = {}): RowItem[] =>
  Array.from({ length: count }, (_, i) => makeCard(from + i, overrides));

export function makeRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'trending',
    title: 'Trending Now',
    kind: 'standard',
    items: makeCards(1, 8),
    hasMore: false,
    nextCursor: null,
    ...overrides,
  };
}

export function makeDetail(card: TitleCard, overrides: Partial<TitleDetail> = {}): TitleDetail {
  return {
    ...card,
    userState: card.userState ?? { inMyList: false, rating: null, progress: null },
    overview: 'A fictional story used in tests.',
    tagline: null,
    originalTitle: null,
    releaseDate: '2020-05-01',
    endDate: null,
    status: 'Released',
    countries: ['US'],
    studios: ['Test Studio'],
    voteAverage: 7.5,
    trailerYoutubeKey: null,
    cast: [],
    crew: [],
    seasons: [],
    playTarget: { titleId: card.id, episodeId: null, positionMs: 0, label: 'Play' },
    availableQualities: ['720p', '1080p'],
    audioLanguages: ['en'],
    subtitleLanguages: [],
    collections: [],
    ...overrides,
  };
}

/** Pretends the device has a mouse (hover previews, paged rows) or a touch screen. */
export function mockPointer(fine: boolean) {
  return (query: string) =>
    ({
      matches: query.includes('hover: hover') ? fine : false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}
