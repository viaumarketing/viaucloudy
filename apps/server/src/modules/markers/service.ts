import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import type { DbOrTx } from '../../db/client';
import { episodes, mediaFiles } from '../../db/schema';
import type { JobQueue } from '../../services/jobs';
import type { SettingsService } from '../../services/settings';
import {
  creditsFromFingerprints,
  creditsWindow,
  introFromFingerprints,
  introWindow,
  markersFromChapters,
  probeChapters,
  sanitize,
  type DetectedMarkers,
  type WindowedFingerprint,
} from './detect';
import { fingerprint } from './fingerprint';

export const MARKERS_JOBS = {
  /** Detect markers for episodes that need it (after scans, from the admin, and every 15 minutes). */
  detect: 'markers.detect',
  /** Cron: enqueues `detect` (cron queues cannot be deduplicated, the detect queue is). */
  scheduled: 'markers.scheduled',
} as const;

/** Seasons handled per job run; the job re-queues itself while more are waiting. */
const SEASONS_PER_RUN = 10;
/** Neighbours an episode's audio is compared with (before and after it in the season). */
const NEIGHBOURS = 2;

export interface MarkersDeps {
  db: DbOrTx;
  settings: SettingsService;
  jobs: Pick<JobQueue, 'enqueue'>;
  log: FastifyBaseLogger;
  ffmpegPath: string;
  ffprobePath: string;
}

interface SeasonEpisode {
  id: string;
  episodeNumber: number;
  source: 'manual' | 'chapters' | 'fingerprint' | null;
  path: string;
  durationSec: number;
}

export class MarkersService {
  constructor(private readonly deps: MarkersDeps) {}

  /** Queues a detection run (deduplicated). */
  async queue(): Promise<void> {
    await this.deps.jobs.enqueue(MARKERS_JOBS.detect, {}, { singletonKey: 'pending' });
  }

  /**
   * Seasons with an episode whose markers were never looked for, or that got a new file since: detection only ever
   * touches episodes without manual markers.
   */
  async pendingSeasons(limit: number): Promise<string[]> {
    const rows = await this.deps.db
      .selectDistinct({ seasonId: episodes.seasonId })
      .from(episodes)
      .innerJoin(mediaFiles, eq(mediaFiles.episodeId, episodes.id))
      .where(
        and(
          eq(mediaFiles.isMissing, false),
          sql`${mediaFiles.durationMs} is not null`,
          sql`${episodes.markersSource} is distinct from 'manual'`,
          sql`(${episodes.markersCheckedAt} is null or ${episodes.markersCheckedAt} < ${mediaFiles.addedAt})`,
        ),
      )
      .limit(limit);
    return rows.map((r) => r.seasonId);
  }

  /** One job run: a batch of pending seasons; queues itself again while more are waiting. */
  async runPending(): Promise<number> {
    if (!(await this.deps.settings.get('library.detectMarkers'))) return 0;
    const seasons = await this.pendingSeasons(SEASONS_PER_RUN);
    for (const seasonId of seasons) {
      try {
        await this.processSeason(seasonId);
      } catch (err) {
        this.deps.log.warn({ err, seasonId }, 'marker detection failed for a season');
        // Do not retry the same season forever: mark it as looked at.
        await this.deps.db
          .update(episodes)
          .set({ markersCheckedAt: new Date() })
          .where(and(eq(episodes.seasonId, seasonId), sql`${episodes.markersSource} is distinct from 'manual'`));
      }
    }
    if (seasons.length === SEASONS_PER_RUN) await this.queue();
    return seasons.length;
  }

  /** Detects and stores markers for every non-manual episode of a season. */
  async processSeason(seasonId: string): Promise<void> {
    const eps = await this.seasonEpisodes(seasonId);
    if (eps.length === 0) return;
    const results = new Map<string, { markers: DetectedMarkers; source: 'chapters' | 'fingerprint' | null }>();

    // 1. Chapters (cheap, exact when present).
    const needAudio: SeasonEpisode[] = [];
    for (const ep of eps) {
      if (ep.source === 'manual') continue;
      let fromChapters: DetectedMarkers = { introStartMs: null, introEndMs: null, creditsStartMs: null };
      try {
        fromChapters = markersFromChapters(await probeChapters(ep.path, this.deps.ffprobePath), ep.durationSec);
      } catch (err) {
        this.deps.log.debug({ err, episodeId: ep.id }, 'could not read chapters');
      }
      const any = fromChapters.introStartMs !== null || fromChapters.creditsStartMs !== null;
      results.set(ep.id, { markers: fromChapters, source: any ? 'chapters' : null });
      if (fromChapters.introStartMs === null || fromChapters.creditsStartMs === null) needAudio.push(ep);
    }

    // 2. Audio shared with neighbouring episodes (manual ones included as partners).
    if (needAudio.length > 0 && eps.length >= 2) {
      const intros = new Map<string, Promise<WindowedFingerprint>>();
      const tails = new Map<string, Promise<WindowedFingerprint>>();
      const windowed = (cache: Map<string, Promise<WindowedFingerprint>>, ep: SeasonEpisode, w: { start: number; length: number }) => {
        let p = cache.get(ep.id);
        if (!p) {
          p = fingerprint(ep.path, w.start, w.length, { ffmpegPath: this.deps.ffmpegPath })
            .catch((err: unknown) => {
              this.deps.log.debug({ err, episodeId: ep.id }, 'could not fingerprint audio');
              return new Uint32Array(0);
            })
            .then((values) => ({ offsetSec: w.start, values }));
          cache.set(ep.id, p);
        }
        return p;
      };
      for (const ep of needAudio) {
        const index = eps.indexOf(ep);
        const partners = [
          ...eps.slice(index + 1, index + 1 + NEIGHBOURS),
          ...eps.slice(Math.max(0, index - NEIGHBOURS), index).reverse(),
        ];
        const current = results.get(ep.id)!;
        const markers = { ...current.markers };
        let found = false;
        if (markers.introStartMs === null) {
          const self = await windowed(intros, ep, introWindow(ep.durationSec));
          const others = await Promise.all(partners.map((p) => windowed(intros, p, introWindow(p.durationSec))));
          const intro = introFromFingerprints(self, others);
          if (intro) {
            markers.introStartMs = intro.startMs;
            markers.introEndMs = intro.endMs;
            found = true;
          }
        }
        if (markers.creditsStartMs === null) {
          const self = await windowed(tails, ep, creditsWindow(ep.durationSec));
          const others = await Promise.all(partners.map((p) => windowed(tails, p, creditsWindow(p.durationSec))));
          const credits = creditsFromFingerprints(self, others);
          if (credits !== null) {
            markers.creditsStartMs = credits;
            found = true;
          }
        }
        results.set(ep.id, {
          markers: sanitize(markers, ep.durationSec),
          source: current.source ?? (found ? 'fingerprint' : null),
        });
      }
    }

    // 3. Store (never over manual markers, also if an admin set some while this ran).
    const now = new Date();
    for (const [episodeId, { markers, source }] of results) {
      await this.deps.db
        .update(episodes)
        .set({ ...markers, markersSource: source, markersCheckedAt: now })
        .where(and(eq(episodes.id, episodeId), sql`${episodes.markersSource} is distinct from 'manual'`));
    }
    this.deps.log.info(
      {
        seasonId,
        episodes: results.size,
        intros: [...results.values()].filter((r) => r.markers.introStartMs !== null).length,
        credits: [...results.values()].filter((r) => r.markers.creditsStartMs !== null).length,
      },
      'detected skip-intro / credits markers',
    );
  }

  /** Detect again for a show (or one season): clears detected markers, keeps manual ones, queues a run. */
  async redetect(titleId: string): Promise<number> {
    const rows = await this.deps.db
      .update(episodes)
      .set({ markersCheckedAt: null, markersSource: null, introStartMs: null, introEndMs: null, creditsStartMs: null })
      .where(and(eq(episodes.titleId, titleId), sql`${episodes.markersSource} is distinct from 'manual'`))
      .returning({ id: episodes.id });
    await this.queue();
    return rows.length;
  }

  /** The season's episodes with a playable file (the longest one), in episode order. */
  private async seasonEpisodes(seasonId: string): Promise<SeasonEpisode[]> {
    const rows = await this.deps.db
      .select({
        id: episodes.id,
        episodeNumber: episodes.episodeNumber,
        source: episodes.markersSource,
        path: mediaFiles.path,
        durationMs: mediaFiles.durationMs,
      })
      .from(episodes)
      .innerJoin(mediaFiles, eq(mediaFiles.episodeId, episodes.id))
      .where(and(eq(episodes.seasonId, seasonId), eq(mediaFiles.isMissing, false), sql`${mediaFiles.durationMs} > 0`))
      .orderBy(asc(episodes.episodeNumber), sql`${mediaFiles.durationMs} desc`);
    const byEpisode = new Map<string, SeasonEpisode>();
    for (const r of rows) {
      if (byEpisode.has(r.id)) continue;
      byEpisode.set(r.id, { id: r.id, episodeNumber: r.episodeNumber, source: r.source, path: r.path, durationSec: (r.durationMs ?? 0) / 1000 });
    }
    return [...byEpisode.values()];
  }
}

