import { and, count, desc, eq } from 'drizzle-orm';
import type { OfflineProgressItem } from '@viaucloudy/contracts';
import type { Db } from '../../src/db/client';
import { episodes, mediaFiles, myList, titleRatings, watchProgress } from '../../src/db/schema';
import type { SeededAccount } from './accounts';
import type { DemoActivity, EpisodeRef } from './catalog/accounts';
import { daysBefore, hoursBefore } from './util';

/**
 * Viewing activity for the demo profiles, sent the way apps send it: offline progress sync (resume points +
 * finished viewings → history), My List and ratings. Backdated timestamps fill Continue Watching, Top 10
 * (last 7 days) and "Because you watched". A profile that already has activity of a kind is left alone.
 */

export interface ActivityReport {
  profiles: number;
  progressItems: number;
  listItems: number;
  ratings: number;
}

interface Resolver {
  titleId(slug: string): string;
  item(slug: string, episode?: EpisodeRef): Promise<{ titleId: string; episodeId: string | null; durationMs: number }>;
}

function resolver(db: Db, titleIds: Map<string, string>): Resolver {
  const titleId = (slug: string) => {
    const id = titleIds.get(slug);
    if (!id) throw new Error(`Activity refers to unknown demo title "${slug}"`);
    return id;
  };
  const durations = new Map<string, number>();
  return {
    titleId,
    async item(slug, episode) {
      const id = titleId(slug);
      let episodeId: string | null = null;
      if (episode) {
        const m = /^S(\d+)E(\d+)$/.exec(episode);
        if (!m) throw new Error(`Bad episode reference ${episode}`);
        const [ep] = await db
          .select({ id: episodes.id })
          .from(episodes)
          .where(and(eq(episodes.titleId, id), eq(episodes.seasonNumber, Number(m[1])), eq(episodes.episodeNumber, Number(m[2]))));
        if (!ep) throw new Error(`${slug} has no episode ${episode}`);
        episodeId = ep.id;
      }
      const key = `${id}:${episodeId ?? ''}`;
      let durationMs = durations.get(key);
      if (durationMs === undefined) {
        const [file] = await db
          .select({ d: mediaFiles.durationMs })
          .from(mediaFiles)
          .where(and(episodeId ? eq(mediaFiles.episodeId, episodeId) : eq(mediaFiles.titleId, id), eq(mediaFiles.isMissing, false)))
          .orderBy(desc(mediaFiles.durationMs))
          .limit(1);
        durationMs = file?.d ?? 0;
        if (!durationMs) throw new Error(`${slug} ${episode ?? ''} has no probed media file`);
        durations.set(key, durationMs);
      }
      return { titleId: id, episodeId, durationMs };
    },
  };
}

async function progressItems(r: Resolver, a: DemoActivity, now: Date): Promise<OfflineProgressItem[]> {
  const items: OfflineProgressItem[] = [];
  // Distinct timestamps (a minute apart) keep history entries in the intended order.
  for (const [i, w] of (a.watched ?? []).entries()) {
    const it = await r.item(w.title, w.episode);
    const at = new Date(daysBefore(now, w.daysAgo).getTime() - i * 60_000);
    items.push({ titleId: it.titleId, episodeId: it.episodeId, positionMs: it.durationMs, durationMs: it.durationMs, watchedAt: at.toISOString() });
  }
  for (const p of a.inProgress ?? []) {
    const it = await r.item(p.title, p.episode);
    items.push({
      titleId: it.titleId,
      episodeId: it.episodeId,
      positionMs: Math.round(it.durationMs * p.progress),
      durationMs: it.durationMs,
      watchedAt: hoursBefore(now, p.hoursAgo).toISOString(),
    });
  }
  return items;
}

async function countFor(db: Db, table: typeof watchProgress | typeof myList | typeof titleRatings, profileId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(table).where(eq(table.profileId, profileId));
  return Number(row?.n ?? 0);
}

export async function seedActivity(db: Db, accounts: SeededAccount[], titleIds: Map<string, string>, now: Date): Promise<ActivityReport> {
  const r = resolver(db, titleIds);
  const report: ActivityReport = { profiles: 0, progressItems: 0, listItems: 0, ratings: 0 };
  for (const account of accounts) {
    const api = account.api;
    if (!api) continue;
    for (const { spec, profile } of account.profiles) {
      const a = spec.activity;
      if (!a) continue;
      await api.auth.selectProfile({ profileId: profile.id, pin: spec.pin });
      report.profiles++;
      if ((a.watched?.length || a.inProgress?.length) && (await countFor(db, watchProgress, profile.id)) === 0) {
        const items = await progressItems(r, a, now);
        await api.playback.syncOfflineProgress(items);
        report.progressItems += items.length;
      }
      if (a.myList?.length && (await countFor(db, myList, profile.id)) === 0) {
        // Added oldest first, so the first entry of the spec is the most recent ("My List" is newest first).
        for (const slug of [...a.myList].reverse()) await api.catalog.addToMyList(r.titleId(slug));
        report.listItems += a.myList.length;
      }
      const ratings = Object.entries(a.ratings ?? {});
      if (ratings.length && (await countFor(db, titleRatings, profile.id)) === 0) {
        for (const [slug, rating] of ratings) await api.catalog.rate(r.titleId(slug), rating);
        report.ratings += ratings.length;
      }
    }
  }
  return report;
}
