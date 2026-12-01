import { eq } from 'drizzle-orm';
import type { ScanStatus as ScanStatusDto } from '@viaucloudy/contracts';
import { libraries } from '../../db/schema';
import type { LibraryService, ScanStatus, ScanSummary } from '../../services/types';
import { runLibraryScan, ScanAbortedError, type ScannerDeps } from './scanner';

export const SCAN_JOB = 'library.scan';
export const SCHEDULED_SCANS_JOB = 'library.scheduled-scans';
/** Every 15 minutes; libraries are rescanned when their own `scanIntervalMinutes` has elapsed. */
export const SCHEDULED_SCANS_CRON = '*/15 * * * *';
/** A scan queued longer than this without starting is assumed lost and may be queued again. */
const QUEUED_STALE_MS = 30 * 60_000;

export interface ScanJobData {
  libraryId: string;
  full?: boolean;
}

interface MutableStatus {
  state: ScanStatus['state'];
  progress: number | null;
  currentPath: string | null;
  startedAt: Date | null;
  lastSummary: ScanSummary | null;
  /** A queued scan should be a full one (requests are coalesced). */
  queuedFull: boolean;
  /** When the pending job was queued (a job lost by the queue must not block scans forever). */
  queuedAt: number | null;
  /** Another scan was requested while this one ran (changes may have been missed): queue one afterwards. */
  rescanRequested: boolean;
  rescanFull: boolean;
}

/**
 * LibraryService implementation: one scan per library at a time (concurrent calls are coalesced into a single
 * follow-up scan), scans queued through the `library.scan` job (deduplicated per library) and live progress
 * kept in memory for the admin dashboard.
 */
export class LibraryServiceImpl implements LibraryService {
  private readonly statuses = new Map<string, MutableStatus>();
  private readonly running = new Map<string, Promise<ScanSummary>>();
  private readonly followUps = new Map<string, { full: boolean; promise: Promise<ScanSummary> }>();
  private readonly aborted = new Set<string>();
  private closing = false;

  constructor(private readonly deps: ScannerDeps) {}

  private ensure(libraryId: string): MutableStatus {
    let st = this.statuses.get(libraryId);
    if (!st) {
      st = {
        state: 'idle',
        progress: null,
        currentPath: null,
        startedAt: null,
        lastSummary: null,
        queuedFull: false,
        queuedAt: null,
        rescanRequested: false,
        rescanFull: false,
      };
      this.statuses.set(libraryId, st);
    }
    return st;
  }

  /** Status of one library (idle when it was never scanned since start-up). */
  statusOf(libraryId: string): ScanStatusDto {
    const st = this.statuses.get(libraryId);
    return {
      libraryId,
      state: st?.state ?? 'idle',
      progress: st?.progress ?? null,
      currentPath: st?.currentPath ?? null,
      startedAt: st?.startedAt?.toISOString() ?? null,
      lastSummary: st?.lastSummary ?? null,
    };
  }

  status(): ScanStatus[] {
    return [...this.statuses.keys()].map((id) => this.statusOf(id));
  }

  async requestScan(libraryId: string, opts: { full?: boolean } = {}): Promise<void> {
    if (this.closing) return;
    const st = this.ensure(libraryId);
    if (st.state === 'scanning') {
      // pg-boss may refuse a second job while one with the same singleton key is active: remember instead.
      st.rescanRequested = true;
      st.rescanFull ||= !!opts.full;
      return;
    }
    if (opts.full) st.queuedFull = true;
    // Already waiting for a worker (deduplicated) — unless that job looks lost.
    if (st.state === 'queued' && st.queuedAt !== null && Date.now() - st.queuedAt < QUEUED_STALE_MS) return;
    st.state = 'queued';
    st.queuedAt = Date.now();
    try {
      await this.deps.jobs.enqueue<ScanJobData>(
        SCAN_JOB,
        { libraryId, full: !!opts.full },
        { singletonKey: `library-scan:${libraryId}`, retryLimit: 1 },
      );
    } catch (err) {
      // Queue not started yet (early boot): run in-process instead of losing the request.
      this.deps.log.warn({ err, libraryId }, 'could not queue library scan; scanning in-process');
      void this.scanLibrary(libraryId, opts).catch((e) => this.logScanError(libraryId, e));
    }
  }

  /** `library.scan` job handler. */
  async handleScanJob(data: ScanJobData): Promise<void> {
    const st = this.statuses.get(data.libraryId);
    const full = !!data.full || !!st?.queuedFull;
    if (st) st.queuedFull = false;
    try {
      await this.scanLibrary(data.libraryId, { full });
      // New episodes: look for their skip-intro / credits markers (no-op when nothing is pending).
      await this.deps.jobs.enqueue('markers.detect', {}, { singletonKey: 'pending' });
    } catch (err) {
      if (err instanceof ScanAbortedError) {
        // Library deleted or the app is shutting down: nothing to retry.
        if (err.reason === 'not_found') this.statuses.delete(data.libraryId);
        return;
      }
      throw err;
    }
  }

  async scanLibrary(libraryId: string, opts: { full?: boolean } = {}): Promise<ScanSummary> {
    if (this.closing) throw new ScanAbortedError('Server is shutting down');
    const current = this.running.get(libraryId);
    if (current) {
      const existing = this.followUps.get(libraryId);
      if (existing) {
        existing.full ||= !!opts.full;
        return existing.promise;
      }
      const entry = { full: !!opts.full, promise: undefined as unknown as Promise<ScanSummary> };
      entry.promise = current
        .catch(() => undefined)
        .then(() => {
          this.followUps.delete(libraryId);
          return this.scanLibrary(libraryId, { full: entry.full });
        });
      this.followUps.set(libraryId, entry);
      return entry.promise;
    }

    const st = this.ensure(libraryId);
    st.state = 'scanning';
    st.queuedAt = null;
    st.startedAt = new Date();
    st.progress = null;
    st.currentPath = null;
    this.aborted.delete(libraryId);
    const shouldAbort = () => this.closing || this.aborted.has(libraryId);
    const run = (async () => {
      try {
        const summary = await runLibraryScan(this.deps, libraryId, opts, {
          onProgress: (p, v) => {
            st.currentPath = p;
            st.progress = v;
          },
          shouldAbort,
        });
        st.lastSummary = summary;
        return summary;
      } catch (err) {
        // A library deleted mid-step makes the next write fail (FK violation) before the abort checkpoint is
        // reached; that is an abort, not a scan failure worth retrying or logging as an error.
        if (!(err instanceof ScanAbortedError) && shouldAbort()) throw new ScanAbortedError('Scan aborted');
        throw err;
      } finally {
        this.running.delete(libraryId);
        st.state = 'idle';
        st.progress = null;
        st.currentPath = null;
        st.startedAt = null;
        if (st.rescanRequested && !this.closing && !this.aborted.has(libraryId) && !this.followUps.has(libraryId)) {
          const full = st.rescanFull;
          st.rescanRequested = false;
          st.rescanFull = false;
          void this.requestScan(libraryId, { full }).catch((e) => this.logScanError(libraryId, e));
        }
      }
    })();
    this.running.set(libraryId, run);
    return run;
  }

  /** `library.scheduled-scans` job: queue scans for enabled libraries whose interval has elapsed. */
  async runScheduledScans(now = new Date()): Promise<string[]> {
    const rows = await this.deps.db
      .select({ id: libraries.id, interval: libraries.scanIntervalMinutes, lastStarted: libraries.lastScanStartedAt })
      .from(libraries)
      .where(eq(libraries.isEnabled, true));
    const due: string[] = [];
    for (const r of rows) {
      if (r.interval <= 0) continue;
      // One minute of slack so a 15-minute interval is not skipped because of cron jitter.
      const elapsed = r.lastStarted ? now.getTime() - r.lastStarted.getTime() : Infinity;
      if (elapsed >= r.interval * 60_000 - 60_000) due.push(r.id);
    }
    for (const id of due) await this.requestScan(id);
    return due;
  }

  /** Library deleted: abort its running scan and drop its status. */
  forget(libraryId: string): void {
    this.aborted.add(libraryId);
    this.statuses.delete(libraryId);
  }

  /**
   * App shutdown: refuse new scans, abort running ones (they stop at the next file / step) and wait for them
   * to unwind. Called from the module's `preClose` hook, i.e. before the job queue and the DB pool are closed.
   * Idempotent.
   */
  async close(): Promise<void> {
    this.closing = true;
    await Promise.allSettled([...this.running.values(), ...[...this.followUps.values()].map((f) => f.promise)]);
  }

  private logScanError(libraryId: string, err: unknown): void {
    if (err instanceof ScanAbortedError) return;
    this.deps.log.error({ err, libraryId }, 'library scan failed');
  }
}
