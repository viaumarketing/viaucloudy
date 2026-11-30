import type { PlayerAdapter, SideloadedSubtitle } from '@viaucloudy/app-core';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { activeCueText, parseWebVtt, type Cue } from '../../player/webvtt';
import { Text } from '../../ui/Text';
import { safe, u } from '../../ui/theme';

/** How often the position is read while subtitles are on (cue changes land within this). */
const TICK_MS = 200;

/** Loads a side-loaded WebVTT track; `failed` when it cannot be fetched or read. */
export function useSubtitleCues(track: SideloadedSubtitle | null): { cues: Cue[]; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; cues: Cue[]; failed: boolean }>({ url: null, cues: [], failed: false });
  const url = track?.url ?? null;
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    setState({ url, cues: [], failed: false });
    fetch(url, { signal: controller.signal, headers: { accept: 'text/vtt' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const cues = parseWebVtt(await response.text());
        if (!controller.signal.aborted) setState({ url, cues, failed: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ url, cues: [], failed: true });
      });
    return () => controller.abort();
  }, [url]);
  return url && state.url === url ? { cues: state.cues, failed: state.failed } : { cues: [], failed: false };
}

/**
 * The subtitles of the player, drawn by the app: the cue at the player's position, bottom centre, white on a
 * dark plate (legible over any picture from across the room), lifted above the controls while they show.
 */
export function SubtitleOverlay({
  cues,
  adapter,
  raised,
}: {
  cues: Cue[];
  adapter: PlayerAdapter;
  /** The controls are showing: sit above them. */
  raised: boolean;
}) {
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
    <View pointerEvents="none" style={[styles.host, { bottom: raised ? u(300) : safe.y + u(36) }]} testID="player-subtitles">
      {text.split('\n').map((line, index) => (
        <View key={`${index}-${line}`} style={styles.plate}>
          <Text variant="heading" weight="semibold" align="center" style={styles.line}>
            {line}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: safe.x, right: safe.x, alignItems: 'center', gap: u(6) },
  plate: {
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    borderRadius: u(8),
    paddingHorizontal: u(18),
    paddingVertical: u(4),
    maxWidth: u(1500),
  },
  line: { fontSize: u(44), lineHeight: u(58) },
});
