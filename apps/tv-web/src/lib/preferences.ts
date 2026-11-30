import { useSyncExternalStore } from 'react';
import { storage } from '../platform/storage';

/**
 * Settings of this TV (not of the profile): which video engine plays HLS.
 * - `auto`: hls.js over Media Source Extensions where the engine has them for H.264 (error recovery, steady
 *   buffering), else the TV's built-in HLS player;
 * - `native`: always the TV's built-in player (Tizen / webOS `<video>` HLS) — the escape hatch for a model whose
 *   MSE implementation misbehaves.
 */
export type PlayerEngine = 'auto' | 'native';

const KEY = 'viaucloudy.tv.player-engine';
const listeners = new Set<() => void>();

export function getPlayerEngine(): PlayerEngine {
  return storage.get(KEY) === 'native' ? 'native' : 'auto';
}

export function setPlayerEngine(engine: PlayerEngine): void {
  if (engine === 'auto') storage.remove(KEY);
  else storage.set(KEY, engine);
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function usePlayerEngine(): PlayerEngine {
  return useSyncExternalStore(subscribe, getPlayerEngine, getPlayerEngine);
}
