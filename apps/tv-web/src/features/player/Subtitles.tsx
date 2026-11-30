import type { SideloadedSubtitle } from '@viaucloudy/app-core';
import { useEffect, useState } from 'react';
import type { TvPlayerAdapter } from '../../player/adapter';
import { activeCueText, parseWebVtt, type Cue } from '../../player/webvtt';

/** How often the position is read while subtitles are on (cue changes land within this). */
const TICK_MS = 200;

/** The side-loaded subtitle the controller chose (profile preference, or the viewer's pick in the panel). */
export function useSideloadedSubtitle(adapter: TvPlayerAdapter | null): SideloadedSubtitle | null {
  const [track, setTrack] = useState<SideloadedSubtitle | null>(null);
  useEffect(() => (adapter ? adapter.subscribeSubtitle(setTrack) : undefined), [adapter]);
  return track;
}

/** Loads a side-loaded WebVTT track (absolute URL with the stream token); `failed` when it cannot be read. */
export function useSubtitleCues(track: SideloadedSubtitle | null): { cues: Cue[]; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; cues: Cue[]; failed: boolean }>({ url: null, cues: [], failed: false });
  const url = track?.url ?? null;
  useEffect(() => {
    if (!url) return;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let cancelled = false;
    setState({ url, cues: [], failed: false });
    fetch(url, { signal: controller?.signal, headers: { accept: 'text/vtt' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const cues = parseWebVtt(await response.text());
        if (!cancelled) setState({ url, cues, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ url, cues: [], failed: true });
      });
    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [url]);
  return url && state.url === url ? { cues: state.cues, failed: state.failed } : { cues: [], failed: false };
}

/**
 * The subtitles, drawn by the app: the cue at the player's position, bottom centre, white on a dark plate (legible
 * over any picture from across the room), lifted above the controls while they show.
 */
export function SubtitleOverlay({ cues, adapter, raised }: { cues: Cue[]; adapter: TvPlayerAdapter; raised: boolean }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (cues.length === 0) {
      setText(null);
      return;
    }
    const tick = () => setText(activeCueText(cues, adapter.getPositionMs()));
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, [cues, adapter]);
  if (!text) return null;
  return (
    <div className={`subtitles ${raised ? 'is-raised' : ''}`} data-testid="player-subtitles" aria-live="off">
      {text.split('\n').map((line, index) => (
        <div key={`${index}-${line}`} className="subtitle-line">
          {line}
        </div>
      ))}
    </div>
  );
}
