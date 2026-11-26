import type { QueryClient } from '@tanstack/react-query';
import { CacheTransaction } from './catalogCache';

/** One optimistic cache change (re-applicable: patches are idempotent "set" operations). */
export interface OptimisticUpdate {
  readonly batch: OptimisticBatch;
  readonly apply: (tx: CacheTransaction) => void;
  failed: boolean;
  settled: boolean;
}

interface OptimisticBatch {
  readonly key: string;
  /** Holds the cache data from before the batch's first update. */
  readonly tx: CacheTransaction;
  readonly updates: OptimisticUpdate[];
}

const registry = new WeakMap<QueryClient, Map<string, OptimisticBatch>>();

/**
 * Overlapping optimistic updates of one kind (My List toggles, ratings …) share a batch: the cache as it was
 * before the first of them plus every update's patch. A failed update restores that state and re-applies the
 * others, so it can neither undo a neighbour's change nor bring back its own after a neighbour failed (restoring
 * per-update snapshots does both). The batch closes when its last update settles.
 */
export function applyOptimistic(
  queryClient: QueryClient,
  key: string,
  apply: (tx: CacheTransaction) => void,
): OptimisticUpdate {
  let batches = registry.get(queryClient);
  if (!batches) registry.set(queryClient, (batches = new Map()));
  let batch = batches.get(key);
  if (!batch) {
    batch = { key, tx: new CacheTransaction(queryClient), updates: [] };
    batches.set(key, batch);
  }
  const update: OptimisticUpdate = { batch, apply, failed: false, settled: false };
  batch.updates.push(update);
  apply(batch.tx);
  return update;
}

/** The update failed: back to the batch's original state, then every update that did not fail again. */
export function revertOptimistic(update: OptimisticUpdate): void {
  update.failed = true;
  const { tx, updates } = update.batch;
  tx.rollback();
  for (const other of updates) if (!other.failed) other.apply(tx);
}

/** Marks the update settled. True when it was the last pending one of its batch (time to refetch). */
export function settleOptimistic(queryClient: QueryClient, update: OptimisticUpdate): boolean {
  update.settled = true;
  const { batch } = update;
  if (batch.updates.some((u) => !u.settled)) return false;
  const batches = registry.get(queryClient);
  if (batches?.get(batch.key) === batch) batches.delete(batch.key);
  return true;
}
