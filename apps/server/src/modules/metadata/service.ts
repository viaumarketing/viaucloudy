import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import {
  ErrorCodes,
  type MetadataProvider,
  type MetadataProviderStatus,
  type MetadataStatusResponse,
  type TitleType,
} from '@viaucloudy/contracts';
import type { Db } from '../../db/client';
import { episodes, libraries, seasons, titleCredits, titles } from '../../db/schema';
import { AppError, errors } from '../../lib/errors';
import type { JobQueue } from '../../services/jobs';
import type { SettingsService } from '../../services/settings';
import type { MatchCandidate, MetadataService } from '../../services/types';
import { applyMetadata, applySeasonsAndEpisodes, type ApplyMode } from './apply';
import {
  HttpRequester,
  mapLimit,
  ProviderAuthError,
  ProviderError,
  ProviderNotConfiguredError,
  ProviderNotFoundError,
  realSleep,
  type FetchLike,
  type Sleep,
} from './http';
import { ImageStore, imageKeySecretFrom } from './images';
import { toTvdbLanguage } from './locale';
import { pickBestMatch, rankCandidates, type ScoringCandidate } from './matching';
import { crossFill, finalizeImages, missingForCrossFill, type FetchContext, type NormalizedTitle, type RemoteImage } from './model';
import { TmdbClient } from './tmdb-client';
import { mapTmdbMovie, mapTmdbTv, tmdbMovieCandidate, tmdbTvCandidate } from './tmdb-mapper';
import type { TmdbSeasonDetails } from './tmdb-types';
import { TvdbClient } from './tvdb-client';
import { mapTvdbSeries, mergeEpisodeTranslations, tvdbCandidate } from './tvdb-mapper';
import type { TvdbEpisode } from './tvdb-types';

export const METADATA_JOBS = {
  refreshTitle: 'metadata.refresh-title',
  refreshContinuing: 'metadata.refresh-continuing',
} as const;

export interface RefreshTitleJob {
  titleId: string;
  force?: boolean;
}

/**
 * Queue key (pg-boss `singletonKey`) of a metadata.refresh-title job. A plain refresh uses the title id — the key
 * the library scanner and the file-assignment route use too, so a title is queued at most once. A forced refresh
 * gets a key of its own: on the deduplicating (`stately`) queue, a plain refresh of the same title already
 * waiting (e.g. queued by a scan) would otherwise swallow it and locked fields would never be overwritten.
 */
export const refreshJobKey = (titleId: string, force = false): string => (force ? `${titleId}:force` : titleId);

/** Provider statuses for shows that still air new episodes (TMDB + TVDB wording). */
export const AIRING_STATUSES = ['Returning Series', 'Continuing', 'In Production', 'Planned', 'Upcoming', 'Pilot'];

/** Outcome of one refresh (exposed for jobs/tests/logging). */
export type RefreshOutcome = 'matched' | 'unmatched' | 'failed' | 'skipped' | 'missing';

export interface MetadataTransport {
  fetch: FetchLike;
  sleep?: Sleep;
  /** Backoff base for retries (tests use tiny values). */
  baseDelayMs?: number;
}

interface Deps {
  db: Db;
  settings: SettingsService;
  jobs: JobQueue;
  configDir: string;
  /** Server secret the (unguessable) image cache keys are derived from. */
  serverSecret: string;
  log: FastifyBaseLogger;
  transport?: MetadataTransport;
}

interface Clients {
  tmdb: TmdbClient | null;
  tvdb: TvdbClient | null;
}

type TitleRow = typeof titles.$inferSelect;
type LibraryRow = typeof libraries.$inferSelect;

/** Don't re-fetch a show's episode list more often than this for scanner-triggered episode refreshes. */
const EPISODE_REFRESH_COOLDOWN_MS = 2 * 60_000;
const MAX_CANDIDATES = 20;

/**
 * Metadata service: identifies titles on TMDB / TVDB, applies details, credits, seasons/episodes and artwork,
 * and keeps the local image cache. Implements the cross-module `MetadataService` interface.
 */
export class MetadataModuleService implements MetadataService {
  readonly images: ImageStore;
  private readonly log: FastifyBaseLogger;
  private transport!: Required<MetadataTransport>;
  private tmdbHttp!: HttpRequester;
  private tvdbHttp!: HttpRequester;
  private imageHttp!: HttpRequester;
  private tmdbClient: { credential: string; client: TmdbClient } | null = null;
  private tvdbClient: { credential: string; client: TvdbClient } | null = null;
  /** Per-title promise chain: refreshes / matches of the same title never run concurrently. */
  private readonly titleChains = new Map<string, Promise<unknown>>();
  private readonly episodeRefreshedAt = new Map<string, number>();

  constructor(private readonly deps: Deps) {
    this.log = deps.log;
    this.setTransport(deps.transport ?? { fetch: (input, init) => globalThis.fetch(input, init) });
    this.images = new ImageStore(deps.configDir, () => this.imageHttp, this.log, { keySecret: imageKeySecretFrom(deps.serverSecret) });
  }

  /** Swap the HTTP transport (tests inject a fixture-backed fetch). Resets cached clients and tokens. */
  setTransport(transport: MetadataTransport): void {
    this.transport = { sleep: realSleep, baseDelayMs: 500, ...transport };
    const common = { fetch: this.transport.fetch, sleep: this.transport.sleep, baseDelayMs: this.transport.baseDelayMs };
    this.tmdbHttp = new HttpRequester({ ...common, concurrency: 8 });
    this.tvdbHttp = new HttpRequester({ ...common, concurrency: 8 });
    this.imageHttp = new HttpRequester({ ...common, concurrency: 8, timeoutMs: 60_000 });
    this.tmdbClient = null;
    this.tvdbClient = null;
  }

  // ---- provider clients (re-created when credentials change) -----------------------------------------

  private async clients(): Promise<Clients> {
    const s = await this.deps.settings.getMany(['metadata.tmdbApiKey', 'metadata.tvdbApiKey', 'metadata.tvdbPin'] as const);
    const tmdbKey = s['metadata.tmdbApiKey'].trim();
    const tvdbKey = s['metadata.tvdbApiKey'].trim();
    const tvdbPin = s['metadata.tvdbPin'].trim();
    if (!tmdbKey) this.tmdbClient = null;
    else if (this.tmdbClient?.credential !== tmdbKey) this.tmdbClient = { credential: tmdbKey, client: new TmdbClient(tmdbKey, this.tmdbHttp) };
    const tvdbCred = `${tvdbKey}\u0000${tvdbPin}`;
    if (!tvdbKey) this.tvdbClient = null;
    else if (this.tvdbClient?.credential !== tvdbCred) {
      this.tvdbClient = { credential: tvdbCred, client: new TvdbClient(tvdbKey, tvdbPin || null, this.tvdbHttp) };
    }
    return { tmdb: this.tmdbClient?.client ?? null, tvdb: this.tvdbClient?.client ?? null };
  }

  async status(): Promise<{ tmdb: boolean; tvdb: boolean }> {
    const c = await this.clients();
    return { tmdb: !!c.tmdb, tvdb: !!c.tvdb };
  }

  /** Live credential test for the admin dashboard. */
  async testProviders(): Promise<MetadataStatusResponse> {
    const c = await this.clients();
    const test = async (client: { testCredentials(): Promise<void> } | null): Promise<MetadataProviderStatus> => {
      if (!client) return { configured: false, ok: false };
      try {
        await client.testCredentials();
        return { configured: true, ok: true };
      } catch (err) {
        return { configured: true, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    };
    const [tmdb, tvdb] = await Promise.all([test(c.tmdb), test(c.tvdb)]);
    return { tmdb, tvdb };
  }

  // ---- search / candidates ---------------------------------------------------------------------------

  /** Default provider for a title type (and library preference for shows), given configured clients. */
  private primaryProvider(type: TitleType, preferred: MetadataProvider | null, c: Clients): MetadataProvider | null {
    if (type === 'movie') return c.tmdb ? 'tmdb' : null;
    if (preferred === 'tvdb' && c.tvdb) return 'tvdb';
    if (c.tmdb) return 'tmdb';
    return c.tvdb ? 'tvdb' : null;
  }

  private async search(
    provider: MetadataProvider,
    type: TitleType,
    query: string,
    year: number | null,
    language: string,
    c: Clients,
  ): Promise<Array<MatchCandidate & ScoringCandidate>> {
    if (provider === 'tmdb') {
      if (!c.tmdb) throw new ProviderNotConfiguredError('tmdb');
      return type === 'movie'
        ? (await c.tmdb.searchMovie(query, { year, language })).map(tmdbMovieCandidate)
        : (await c.tmdb.searchTv(query, { year, language })).map(tmdbTvCandidate);
    }
    if (type === 'movie') throw errors.badRequest('TheTVDB is only used for shows; search TMDB for movies');
    if (!c.tvdb) throw new ProviderNotConfiguredError('tvdb');
    // No `language` filter: TVDB would drop shows without a translation; names are localized from `translations`.
    const results = await c.tvdb.search(query, { type: 'series', year });
    return results.map((r) => tvdbCandidate(r, language)).filter((r): r is NonNullable<typeof r> => r !== null);
  }

  /**
   * `provider` omitted → the provider strategy for `type`, with `preferredProvider` as the library preference
   * (shows: TVDB when preferred and configured, else TMDB). Without a preference TVDB is preferred for shows.
   */
  async searchCandidates(input: {
    type: TitleType;
    query: string;
    year?: number;
    provider?: MetadataProvider;
    preferredProvider?: MetadataProvider;
    language?: string;
  }): Promise<MatchCandidate[]> {
    const c = await this.clients();
    const language = input.language ?? (await this.deps.settings.get('metadata.language'));
    const provider = input.provider ?? this.primaryProvider(input.type, input.preferredProvider ?? 'tvdb', c);
    if (!provider) throw new AppError(503, ErrorCodes.metadataNotConfigured, 'No metadata provider is configured (add a TMDB or TVDB API key)');
    const year = input.year ?? null;
    try {
      let results = await this.search(provider, input.type, input.query, year, language, c);
      // A wrong year in a file name should not hide the right show: fall back to a year-less search.
      if (!results.length && year) results = await this.search(provider, input.type, input.query, null, language, c);
      return rankCandidates({ title: input.query, year }, results)
        .slice(0, MAX_CANDIDATES)
        .map(({ candidate: r }) => ({
          provider: r.provider,
          providerId: r.providerId,
          type: r.type,
          title: r.title,
          year: r.year,
          overview: r.overview,
          posterUrl: r.posterUrl,
        }));
    } catch (err) {
      throw toAppError(err);
    }
  }

  // ---- refresh ------------------------------------------------------------------------------------------

  /** Serialize work per title (job + admin action racing on the same show). */
  private withTitleLock<T>(titleId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.titleChains.get(titleId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.catch(() => undefined);
    this.titleChains.set(titleId, tail);
    void tail.then(() => {
      if (this.titleChains.get(titleId) === tail) this.titleChains.delete(titleId);
    });
    return next;
  }

  private async loadTitle(titleId: string): Promise<{ title: TitleRow; library: LibraryRow } | null> {
    const [row] = await this.deps.db
      .select({ title: titles, library: libraries })
      .from(titles)
      .innerJoin(libraries, eq(libraries.id, titles.libraryId))
      .where(eq(titles.id, titleId))
      .limit(1);
    return row ?? null;
  }

  private async contextFor(library: LibraryRow): Promise<FetchContext> {
    const s = await this.deps.settings.getMany(['metadata.language', 'metadata.country'] as const);
    return { language: library.language || s['metadata.language'], country: (library.country || s['metadata.country']).toUpperCase() };
  }

  async refreshTitle(titleId: string, opts: { force?: boolean } = {}): Promise<void> {
    await this.withTitleLock(titleId, () => this.runRefresh(titleId, { force: !!opts.force }));
  }

  /** Same as refreshTitle but reports the outcome (jobs / tests). */
  refreshTitleWithOutcome(titleId: string, opts: { force?: boolean } = {}): Promise<RefreshOutcome> {
    return this.withTitleLock(titleId, () => this.runRefresh(titleId, { force: !!opts.force }));
  }

  /**
   * The refresh pipeline: identify → fetch primary (+ seasons/episodes) → cross-fill → download artwork →
   * apply in one transaction. Never throws unless `throwOnError` (manual match), so scans and jobs keep going.
   */
  private async runRefresh(titleId: string, opts: { force: boolean; replace?: boolean; throwOnError?: boolean }): Promise<RefreshOutcome> {
    const loaded = await this.loadTitle(titleId);
    if (!loaded) {
      if (opts.throwOnError) throw errors.notFound('Title');
      return 'missing';
    }
    const { title, library } = loaded;
    const log = this.log.child({ titleId, title: title.title });
    const c = await this.clients();
    const ctx = await this.contextFor(library);
    let provider = this.primaryProvider(title.type, library.metadataProvider, c);
    if (!provider) {
      log.info('no metadata provider configured; title left unmatched');
      if (opts.throwOnError) throw new AppError(503, ErrorCodes.metadataNotConfigured, 'No metadata provider is configured');
      // Keep filename-derived title/year; a title that matched before keeps its metadata.
      if (title.metadataStatus !== 'matched') await this.markStatus(titleId, 'unmatched');
      return 'unmatched';
    }

    try {
      let id = await this.identify(title, provider, ctx, c);
      // A stored id of the other provider (e.g. admin matched a TVDB id in a TMDB library) still pins the identity.
      if (id === null) {
        const other: MetadataProvider = provider === 'tmdb' ? 'tvdb' : 'tmdb';
        const otherId = other === 'tmdb' ? title.tmdbId : title.tvdbId;
        if (otherId && (other === 'tmdb' ? c.tmdb : c.tvdb) && (other === 'tmdb' || title.type === 'show')) {
          provider = other;
          id = otherId;
        }
      }
      if (id === null) {
        log.info({ provider, locked: title.isLocked }, 'no confident metadata match');
        if (opts.throwOnError) throw errors.notFound('Match');
        // A locked title is never searched for; without stored ids it simply has no match (the status is not an
        // admin-edited field, and 'unmatched' is what lists it under "Fix match" in the dashboard).
        if (title.metadataStatus !== 'matched') await this.markStatus(titleId, 'unmatched');
        return title.isLocked ? 'skipped' : 'unmatched';
      }

      let data = await this.fetchTitle(provider, title.type, id, ctx, c, true);
      data = finalizeImages(await this.crossFillTitle(data, ctx, c, log));

      const storedId = provider === 'tmdb' ? title.tmdbId : title.tvdbId;
      const mode: ApplyMode = opts.replace ? 'replace' : title.isLocked && !opts.force ? 'fill' : storedId !== id ? 'replace' : 'update';
      const keys = await this.downloadArtwork(title, data, mode);
      if (!(await applyMetadata(this.deps.db, { row: title, data, mode, ctx, keys, force: opts.force }))) {
        if (opts.throwOnError) throw errors.notFound('Title');
        return 'missing'; // deleted while we were fetching (e.g. its library was removed)
      }
      log.info({ provider, providerId: id, mode }, 'metadata applied');
      return 'matched';
    } catch (err) {
      if (opts.throwOnError) throw toAppError(err);
      if (err instanceof ProviderNotFoundError) {
        log.warn({ err: err.message }, 'provider id no longer exists; title marked unmatched');
        await this.markStatus(titleId, 'unmatched');
        return 'unmatched';
      }
      log.warn({ err }, 'metadata refresh failed');
      // A transient outage must not downgrade a title that already has good metadata.
      if (title.metadataStatus !== 'matched') await this.markStatus(titleId, 'failed');
      return 'failed';
    }
  }

  private async markStatus(titleId: string, status: 'unmatched' | 'failed'): Promise<void> {
    await this.deps.db.update(titles).set({ metadataStatus: status, metadataUpdatedAt: new Date() }).where(eq(titles.id, titleId));
  }

  /**
   * Resolve the provider id for a title: stored ids first (scanner tags like {tmdb-123}, earlier matches,
   * manual matches), then lookups by external id, then — unless the title is locked — a scored search.
   */
  private async identify(title: TitleRow, provider: MetadataProvider, ctx: FetchContext, c: Clients): Promise<number | null> {
    if (provider === 'tmdb') {
      const tmdb = c.tmdb!;
      if (title.tmdbId) return title.tmdbId;
      if (title.imdbId) {
        const found = await tmdb.find(title.imdbId, 'imdb_id');
        const hit = title.type === 'movie' ? found.movie_results?.[0] : found.tv_results?.[0];
        if (hit) return hit.id;
      }
      if (title.type === 'show' && title.tvdbId) {
        const hit = (await tmdb.find(title.tvdbId, 'tvdb_id')).tv_results?.[0];
        if (hit) return hit.id;
      }
    } else {
      const tvdb = c.tvdb!;
      if (title.tvdbId) return title.tvdbId;
      if (title.tmdbId && c.tmdb) {
        const ext = await c.tmdb.externalIds('show', title.tmdbId).catch((err) => {
          if (err instanceof ProviderNotFoundError) return null;
          throw err;
        });
        if (ext?.tvdb_id) return ext.tvdb_id;
      }
      if (title.imdbId) {
        const hit = (await tvdb.searchRemoteId(title.imdbId)).find((r) => r.series?.id)?.series?.id;
        if (hit) return hit;
      }
    }
    if (title.isLocked) return null; // never re-identify a locked (manually matched / edited) title
    return this.searchBest(provider, title, ctx, c);
  }

  private async searchBest(provider: MetadataProvider, title: TitleRow, ctx: FetchContext, c: Clients): Promise<number | null> {
    const target = { title: title.title, year: title.year };
    let best = pickBestMatch(target, await this.search(provider, title.type, title.title, title.year, ctx.language, c));
    // File-name years are often off (production vs release year, first-air vs season year): retry without.
    if (!best && title.year) best = pickBestMatch(target, await this.search(provider, title.type, title.title, null, ctx.language, c));
    return best?.candidate.providerId ?? null;
  }

  private async fetchTitle(
    provider: MetadataProvider,
    type: TitleType,
    id: number,
    ctx: FetchContext,
    c: Clients,
    withEpisodes: boolean,
  ): Promise<NormalizedTitle> {
    if (provider === 'tmdb') return this.fetchFromTmdb(c.tmdb!, type, id, ctx, withEpisodes);
    return this.fetchFromTvdb(c.tvdb!, id, ctx, withEpisodes);
  }

  private async englishGenres(tmdb: TmdbClient, type: TitleType): Promise<Map<number, string>> {
    try {
      return new Map((await tmdb.genres(type, 'en')).map((g) => [g.id, g.name]));
    } catch (err) {
      this.log.debug({ err }, 'TMDB genre list unavailable; using localized genre names for slugs');
      return new Map();
    }
  }

  private async fetchFromTmdb(tmdb: TmdbClient, type: TitleType, id: number, ctx: FetchContext, withEpisodes: boolean): Promise<NormalizedTitle> {
    const englishGenres = await this.englishGenres(tmdb, type);
    if (type === 'movie') {
      const details = await tmdb.movie(id, ctx.language);
      const ref = details.belongs_to_collection;
      const collection = ref?.id
        ? await tmdb.collection(ref.id, ctx.language).catch((err) => {
            this.log.debug({ err, collectionId: ref.id }, 'TMDB collection unavailable');
            return null;
          })
        : null;
      return mapTmdbMovie(details, ctx, { englishGenres, collection });
    }
    const details = await tmdb.tv(id, ctx.language);
    let seasonDetails: TmdbSeasonDetails[] | null = null;
    if (withEpisodes) {
      const numbers = (details.seasons ?? []).map((s) => s.season_number).filter((n) => Number.isInteger(n) && n >= 0);
      const fetched = await mapLimit(numbers, 4, (n) =>
        tmdb.season(id, n, ctx.language).catch((err) => {
          if (err instanceof ProviderNotFoundError) return null; // season listed but not published yet
          throw err;
        }),
      );
      seasonDetails = fetched.filter((s): s is TmdbSeasonDetails => s !== null);
    }
    return mapTmdbTv(details, ctx, { englishGenres, seasons: seasonDetails });
  }

  private async fetchFromTvdb(tvdb: TvdbClient, id: number, ctx: FetchContext, withEpisodes: boolean): Promise<NormalizedTitle> {
    const series = await tvdb.seriesExtended(id);
    let artworks = series.artworks ?? [];
    if (!artworks.length) {
      artworks = await tvdb.seriesArtworks(id).catch((err) => {
        this.log.debug({ err, tvdbId: id }, 'TVDB artworks unavailable');
        return [];
      });
    }
    const episodeList = withEpisodes ? await this.tvdbEpisodes(tvdb, id, ctx.language) : null;
    return mapTvdbSeries(series, ctx, { episodes: episodeList, artworks });
  }

  /** Episodes in the library language with English fallback; original-language list as a last resort. */
  private async tvdbEpisodes(tvdb: TvdbClient, id: number, language: string): Promise<TvdbEpisode[]> {
    const lang = toTvdbLanguage(language);
    const fetchLang = (l: string | null) =>
      tvdb.seriesEpisodes(id, l).catch((err) => {
        if (err instanceof ProviderNotFoundError) return [] as TvdbEpisode[]; // no translation in that language
        throw err;
      });
    const preferred = await fetchLang(lang);
    const english = lang === 'eng' ? [] : await fetchLang('eng');
    const merged = mergeEpisodeTranslations(preferred, english);
    return merged.length ? merged : fetchLang(null);
  }

  /**
   * Shows: when the primary provider lacks overview / logo / backdrop / certification / ratings, fetch the same
   * show from the other provider (by external id) and fill only the gaps. Best effort.
   */
  private async crossFillTitle(data: NormalizedTitle, ctx: FetchContext, c: Clients, log: FastifyBaseLogger): Promise<NormalizedTitle> {
    if (data.type !== 'show') return data;
    const missing = missingForCrossFill(data, ctx.country);
    if (!missing.length) return data;
    try {
      if (data.provider === 'tvdb' && c.tmdb) {
        let tmdbId = data.tmdbId;
        if (!tmdbId && data.tvdbId) tmdbId = (await c.tmdb.find(data.tvdbId, 'tvdb_id')).tv_results?.[0]?.id ?? null;
        if (!tmdbId && data.imdbId) tmdbId = (await c.tmdb.find(data.imdbId, 'imdb_id')).tv_results?.[0]?.id ?? null;
        if (!tmdbId) return data;
        log.debug({ missing, tmdbId }, 'cross-filling from TMDB');
        return crossFill(data, await this.fetchFromTmdb(c.tmdb, 'show', tmdbId, ctx, false));
      }
      if (data.provider === 'tmdb' && c.tvdb) {
        let tvdbId = data.tvdbId;
        if (!tvdbId && data.imdbId) tvdbId = (await c.tvdb.searchRemoteId(data.imdbId)).find((r) => r.series?.id)?.series?.id ?? null;
        if (!tvdbId) return data;
        log.debug({ missing, tvdbId }, 'cross-filling from TVDB');
        return crossFill(data, await this.fetchFromTvdb(c.tvdb, tvdbId, ctx, false));
      }
    } catch (err) {
      log.warn({ err }, 'cross-fill failed; using primary provider data only');
    }
    return data;
  }

  /**
   * Download the artwork that will actually be used. In `fill` mode, artwork for fields/rows that already
   * have an image is skipped (they keep theirs).
   */
  private async downloadArtwork(title: TitleRow, data: NormalizedTitle, mode: ApplyMode): Promise<Map<string, string>> {
    const fill = mode === 'fill';
    const wanted: Array<RemoteImage | null> = [];
    if (!fill || !title.posterKey) wanted.push(data.images.poster);
    if (!fill || !title.backdropKey) wanted.push(data.images.backdrop);
    if (!fill || !title.thumbKey) wanted.push(data.images.thumb);
    if (!fill || !title.logoKey) wanted.push(data.images.logo);
    if (data.collection) wanted.push(data.collection.poster, data.collection.backdrop);
    if (fill) {
      const [hasCredits] = await this.deps.db
        .select({ id: titleCredits.id })
        .from(titleCredits)
        .where(eq(titleCredits.titleId, title.id))
        .limit(1);
      if (!hasCredits) wanted.push(...data.credits.map((c) => c.image));
    } else {
      wanted.push(...data.credits.map((c) => c.image));
    }
    wanted.push(...(await this.episodeArtwork(title.id, data, fill)));
    return this.images.ensureMany(wanted);
  }

  /** Season posters + episode stills to download (in `fill` mode only for rows without art). */
  private async episodeArtwork(titleId: string, data: NormalizedTitle, fill: boolean): Promise<Array<RemoteImage | null>> {
    if (!data.seasons || !data.episodes) return [];
    const db = this.deps.db;
    const [storedSeasons, storedEpisodes] = fill
      ? await Promise.all([
          db.select({ n: seasons.seasonNumber, key: seasons.posterKey }).from(seasons).where(eq(seasons.titleId, titleId)),
          db
            .select({ s: episodes.seasonNumber, e: episodes.episodeNumber, key: episodes.stillKey })
            .from(episodes)
            .where(eq(episodes.titleId, titleId)),
        ])
      : [[], []];
    const seasonHasArt = new Set(storedSeasons.filter((s) => s.key).map((s) => s.n));
    const episodeHasArt = new Set(storedEpisodes.filter((e) => e.key).map((e) => `${e.s}x${e.e}`));
    return [
      ...data.seasons.filter((s) => !seasonHasArt.has(s.seasonNumber)).map((s) => s.poster),
      ...data.episodes.filter((e) => !episodeHasArt.has(`${e.seasonNumber}x${e.episodeNumber}`)).map((e) => e.still),
    ];
  }

  // ---- manual match --------------------------------------------------------------------------------------

  /**
   * Pin a title to a provider id: stored ids of the previous identity are cleared, the title is locked (never
   * auto re-identified) and refreshed from scratch. Unknown ids → 404 and the previous state is restored.
   */
  async applyMatch(titleId: string, provider: MetadataProvider, providerId: number): Promise<void> {
    await this.withTitleLock(titleId, async () => {
      const loaded = await this.loadTitle(titleId);
      if (!loaded) throw errors.notFound('Title');
      const { title } = loaded;
      if (provider === 'tvdb' && title.type === 'movie') throw errors.badRequest('TheTVDB matches are only supported for shows');
      const c = await this.clients();
      if (!(provider === 'tmdb' ? c.tmdb : c.tvdb)) {
        throw new AppError(503, ErrorCodes.metadataNotConfigured, `${provider.toUpperCase()} is not configured`);
      }
      const previous = {
        tmdbId: title.tmdbId,
        tvdbId: title.tvdbId,
        imdbId: title.imdbId,
        isLocked: title.isLocked,
        metadataStatus: title.metadataStatus,
      };
      await this.deps.db
        .update(titles)
        .set({
          tmdbId: provider === 'tmdb' ? providerId : null,
          tvdbId: provider === 'tvdb' ? providerId : null,
          imdbId: null,
          isLocked: true,
        })
        .where(eq(titles.id, titleId));
      try {
        await this.runRefresh(titleId, { force: true, replace: true, throwOnError: true });
      } catch (err) {
        await this.deps.db.update(titles).set(previous).where(eq(titles.id, titleId));
        throw err;
      }
    });
  }

  // ---- episodes for the scanner ------------------------------------------------------------------------

  /**
   * Make sure episode rows exist for a matched show (the scanner calls this when files show up for episodes
   * we don't know yet). Only adds/fills — never overwrites. Rate-limited per show.
   */
  async refreshShowEpisodes(titleId: string): Promise<void> {
    const last = this.episodeRefreshedAt.get(titleId);
    if (last && Date.now() - last < EPISODE_REFRESH_COOLDOWN_MS) return;
    await this.withTitleLock(titleId, async () => {
      const again = this.episodeRefreshedAt.get(titleId);
      if (again && Date.now() - again < EPISODE_REFRESH_COOLDOWN_MS) return; // done while we waited
      const loaded = await this.loadTitle(titleId);
      if (!loaded || loaded.title.type !== 'show') return;
      const { title, library } = loaded;
      const c = await this.clients();
      const preferred = this.primaryProvider('show', library.metadataProvider, c);
      const provider: MetadataProvider | null =
        preferred === 'tvdb' && title.tvdbId ? 'tvdb' : title.tmdbId && c.tmdb ? 'tmdb' : title.tvdbId && c.tvdb ? 'tvdb' : null;
      if (!provider) return; // not matched yet → the regular refresh will create episodes
      try {
        const ctx = await this.contextFor(library);
        const data = await this.fetchTitle(provider, 'show', provider === 'tmdb' ? title.tmdbId! : title.tvdbId!, ctx, c, true);
        const keys = await this.images.ensureMany(await this.episodeArtwork(titleId, data, true));
        await this.deps.db.transaction((tx) => applySeasonsAndEpisodes(tx, titleId, data, 'fill', keys));
        this.episodeRefreshedAt.set(titleId, Date.now());
        if (this.episodeRefreshedAt.size > 10_000) this.episodeRefreshedAt.clear();
      } catch (err) {
        this.log.warn({ err, titleId }, 'episode refresh failed');
      }
    });
  }

  // ---- bulk / scheduled ------------------------------------------------------------------------------------

  private async enqueueRefreshes(ids: string[], force: boolean): Promise<number> {
    // Deduplicated per title and per kind (see refreshJobKey): a waiting plain refresh never absorbs a forced one.
    await mapLimit(ids, 10, (titleId) =>
      this.deps.jobs.enqueue<RefreshTitleJob>(
        METADATA_JOBS.refreshTitle,
        { titleId, force },
        { singletonKey: refreshJobKey(titleId, force) },
      ),
    );
    return ids.length;
  }

  /** Queue a refresh of every title (optionally one library). Returns how many were queued. */
  async refreshAll(opts: { force?: boolean; libraryId?: string } = {}): Promise<number> {
    const rows = await this.deps.db
      .select({ id: titles.id })
      .from(titles)
      .where(opts.libraryId ? eq(titles.libraryId, opts.libraryId) : undefined)
      .orderBy(titles.addedAt);
    return this.enqueueRefreshes(
      rows.map((r) => r.id),
      !!opts.force,
    );
  }

  /**
   * Daily: refresh shows that are still airing (new episodes, air dates, artwork) and retry titles whose last
   * refresh failed (provider outage).
   */
  async refreshContinuing(): Promise<number> {
    const rows = await this.deps.db
      .select({ id: titles.id })
      .from(titles)
      .where(
        or(
          and(
            eq(titles.type, 'show'),
            inArray(titles.status, AIRING_STATUSES),
            or(isNotNull(titles.tmdbId), isNotNull(titles.tvdbId)),
          ),
          eq(titles.metadataStatus, 'failed'),
        ),
      )
      .orderBy(sql`${titles.metadataUpdatedAt} asc nulls first`);
    return this.enqueueRefreshes(
      rows.map((r) => r.id),
      false,
    );
  }
}

/** Map provider failures onto API errors for admin endpoints. */
export function toAppError(err: unknown): unknown {
  if (err instanceof AppError) return err;
  if (err instanceof ProviderNotConfiguredError) return new AppError(503, ErrorCodes.metadataNotConfigured, err.message);
  if (err instanceof ProviderNotFoundError) return new AppError(404, ErrorCodes.notFound, `No ${err.provider.toUpperCase()} entry with that id`);
  if (err instanceof ProviderAuthError) return new AppError(502, ErrorCodes.metadataProviderError, err.message);
  if (err instanceof ProviderError) return new AppError(502, ErrorCodes.metadataProviderError, err.message);
  return err;
}

