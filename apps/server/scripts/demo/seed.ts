import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { App } from '../../src/app';
import { BillingModuleService } from '../../src/modules/billing/service';
import { MetadataModuleService } from '../../src/modules/metadata/service';
import { InlineJobQueue } from '../../src/services/jobs';
import { DemoSeedError, ensureAccounts, ensureOwner, forgetSeedDevices, signOutAll } from './accounts';
import type { ApiClient } from './api';
import { seedActivity, type ActivityReport } from './activity';
import { DemoArtworkStore } from './artwork';
import { DEMO_ACCOUNTS, DEMO_CATALOG, DEMO_PASSWORD, type DemoAccount, type DemoCatalog } from './catalog';
import { countTitles, ensureCollections, ensureEpisodeMarkers, ensureLibraries, insideMediaRoots } from './library';
import { ensureDemoMedia, type MediaReport } from './media/generate';
import { applyDemoMetadata } from './metadata';

export { DemoSeedError } from './accounts';

/** Audit-log action written when a seed run completed. */
export const DEMO_SEED_AUDIT_ACTION = 'demo.seed';

export interface SeedDemoOptions {
  /** Where the sample media lives / is generated (cached: existing files are reused). */
  mediaDir: string;
  catalog?: DemoCatalog;
  accounts?: DemoAccount[];
  password?: string;
  /** Reference time for backdated activity / "added" dates. */
  now?: Date;
  /** Rendered-artwork cache shared by every run using the same media; null disables it. */
  artworkCacheDir?: string | null;
  mediaConcurrency?: number;
  log?: (msg: string) => void;
}

export interface SeededAccountSummary {
  email: string;
  password: string;
  role: DemoAccount['role'];
  plan: string | null;
  purpose: string;
  profiles: Array<{ name: string; isKids: boolean; pin: string | null }>;
  created: boolean;
}

export interface SeedDemoResult {
  media: MediaReport;
  libraryIds: { movies: string; shows: string };
  titles: { movies: number; shows: number; episodes: number };
  metadata: { applied: number; skipped: number; missing: string[] };
  /** Catalog slug → title id. */
  titleIds: Map<string, string>;
  markers: number;
  collectionsCreated: number;
  artwork: { rendered: number; reused: number };
  activity: ActivityReport;
  accounts: SeededAccountSummary[];
  durationMs: number;
}

/**
 * Seeds a complete demo server into `app` (built with the in-process job queue): sample media → libraries +
 * real scan → fictional metadata and generated artwork → accounts, profiles, subscriptions → viewing activity,
 * My List, ratings, a collection. Idempotent: re-running only adds what is missing.
 */
export async function seedDemo(app: App, opts: SeedDemoOptions): Promise<SeedDemoResult> {
  const started = Date.now();
  const log = opts.log ?? (() => undefined);
  const catalog = opts.catalog ?? DEMO_CATALOG;
  const specs = opts.accounts ?? DEMO_ACCOUNTS;
  const password = opts.password ?? DEMO_PASSWORD;
  const now = opts.now ?? new Date();
  const mediaDir = path.resolve(opts.mediaDir);

  const jobs = app.services.jobs;
  if (!(jobs instanceof InlineJobQueue)) {
    throw new DemoSeedError('seedDemo needs an app built with the in-process job queue (buildApp({ jobs: "inline" }))');
  }
  // The seed uses module internals (default plans, the image store) that the cross-module interfaces hide.
  const { billing, metadata: metadataService } = app.services;
  if (!(billing instanceof BillingModuleService) || !(metadataService instanceof MetadataModuleService)) {
    throw new DemoSeedError('seedDemo needs the billing and metadata modules registered (buildApp)');
  }
  await mkdir(mediaDir, { recursive: true });
  if (!(await insideMediaRoots(mediaDir, app.config.mediaRoots))) {
    throw new DemoSeedError(`${mediaDir} is not inside MEDIA_ROOTS (${app.config.mediaRoots.join(', ')}); add it so libraries can point there`);
  }

  log('1/6 Sample media');
  const media = await ensureDemoMedia(catalog, mediaDir, { log, concurrency: opts.mediaConcurrency });

  // Metadata refresh jobs queued by the scanner must not run: they would race the demo metadata (and would
  // ask TMDB/TVDB about fictional titles if keys were configured). Recorded jobs are simply dropped.
  await jobs.drain();
  const autoRun = jobs.autoRun;
  jobs.autoRun = false;
  const opened: Array<{ api: ApiClient | null; userId: string }> = [];
  try {
    await billing.plans.ensureDefaults();
    const ownerSpec = specs.find((s) => s.role === 'owner');
    if (!ownerSpec) throw new DemoSeedError('The demo accounts need an owner');
    const owner = await ensureOwner(app, ownerSpec, password);
    opened.push(owner);

    log('2/6 Libraries + scan');
    const libs = await ensureLibraries(app, owner.api, mediaDir);
    const libraryIds = { movies: libs.movies.id, shows: libs.shows.id };

    log('3/6 Metadata + artwork');
    const art = new DemoArtworkStore(
      metadataService.images,
      opts.artworkCacheDir === undefined ? path.join(mediaDir, '.artwork-cache') : opts.artworkCacheDir,
    );
    const metadata = await applyDemoMetadata(app.db, { catalog, mediaDir, libraryIds: [libs.movies.id, libs.shows.id], art, now, log });
    if (metadata.missing.length) {
      // Activity, collections and the completion marker all need the full catalog: stop with a clear message.
      throw new DemoSeedError(
        `The library scan found no title for: ${metadata.missing.join(', ')}. Check the files under ${mediaDir} ` +
          '(delete the folder to regenerate the sample media).',
      );
    }
    const markers = await ensureEpisodeMarkers(app, owner.api, catalog.shows, metadata.titleIds);
    const collectionsCreated = await ensureCollections(app, owner.api, catalog, metadata.titleIds, art);

    log('4/6 Accounts, profiles, subscriptions');
    const accounts = await ensureAccounts(app, owner, specs, password, log, (session) => opened.push(session));

    log('5/6 Viewing activity, My List, ratings');
    const activity = await seedActivity(app.db, accounts, metadata.titleIds, now);

    log('6/6 Done');
    const titleCounts = await countTitles(app, libraryIds);
    // Completion marker (dev-stack re-runs a seed that was interrupted before reaching this point).
    await app.services.audit.record({
      actorUserId: owner.userId,
      action: DEMO_SEED_AUDIT_ACTION,
      targetType: 'server',
      meta: { ...titleCounts, accounts: accounts.length, metadataApplied: metadata.applied },
    });
    return {
      media,
      libraryIds,
      titles: titleCounts,
      metadata: { applied: metadata.applied, skipped: metadata.skipped, missing: metadata.missing },
      titleIds: metadata.titleIds,
      markers,
      collectionsCreated,
      artwork: { rendered: art.rendered, reused: art.reused },
      activity,
      accounts: accounts.map((a) => ({
        email: a.spec.email,
        password,
        role: a.spec.role,
        plan: a.spec.plan,
        purpose: a.spec.purpose,
        profiles: a.spec.profiles.map((p) => ({ name: p.name, isKids: !!p.isKids, pin: p.pin ?? null })),
        created: a.created,
      })),
      durationMs: Date.now() - started,
    };
  } finally {
    await signOutAll(opened);
    // Best effort: a failed clean-up must not hide the error that ended the run.
    await forgetSeedDevices(app.db, [...new Set(opened.map((o) => o.userId))]).catch(() => 0);
    jobs.autoRun = autoRun;
  }
}
