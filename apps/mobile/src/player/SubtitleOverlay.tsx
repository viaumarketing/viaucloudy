import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fonts } from '../ui/theme';
import type { ExpoVideoAdapter } from './expoVideoAdapter';
import { activeCueText, parseWebVtt, type Cue } from './webvtt';

/**
 * Draws the side-loaded subtitle track (WebVTT from the server) over the video, in step with the playback
 * position. Shown above the seek bar while the controls are up.
 */
export function SubtitleOverlay({
  adapter,
  positionMs,
  bottom,
  large,
}: {
  adapter: ExpoVideoAdapter;
  positionMs: number;
  bottom: number;
  /** Bigger text on tablets. */
  large: boolean;
}) {
  const track = useSyncExternalStore(
    adapter.subscribeSubtitles,
    adapter.getSubtitleTrack,
    adapter.getSubtitleTrack,
  );
  const url = track?.url ?? null;
  const [loaded, setLoaded] = useState<{ url: string; cues: Cue[] } | null>(null);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal, headers: { accept: 'text/vtt' } })
      .then((response) =>
        response.ok ? response.text() : Promise.reject(new Error(String(response.status))),
      )
      .then((text) => setLoaded({ url, cues: parseWebVtt(text) }))
      // A track that cannot be loaded shows nothing (the stream keeps playing).
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ url, cues: [] });
      });
    return () => controller.abort();
  }, [url]);

  const text = url && loaded?.url === url ? activeCueText(loaded.cues, positionMs) : null;
  if (!text) return null;
  return (
    <View
      style={[styles.wrap, { bottom }]}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
    >
      <Text
        style={[styles.cue, large && styles.cueLarge]}
        lang={track?.language ?? undefined}
        maxFontSizeMultiplier={1.4}
      >
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 24, right: 24, alignItems: 'center' },
  cue: {
    color: '#FFFFFF',
    backgroundColor: 'rgba(0,0,0,0.72)',
    fontFamily: fonts.semibold,
    fontSize: 18,
    lineHeight: 25,
    textAlign: 'center',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 4,
    overflow: 'hidden',
  },
  cueLarge: { fontSize: 24, lineHeight: 32 },
});
