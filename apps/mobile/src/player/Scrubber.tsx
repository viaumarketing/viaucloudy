import { formatPlaybackTime } from '@viaucloudy/app-core';
import { useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { colors } from '../ui/theme';

export interface ScrubberProps {
  positionMs: number;
  durationMs: number;
  /** Intro / credits markers drawn on the track. */
  markers?: Array<{ startMs: number; endMs: number }>;
  onScrub(positionMs: number | null): void;
  onSeek(positionMs: number): void;
  disabled?: boolean;
}

const STEP_MS = 10_000;

/** Position → fraction of the track, clamped. */
export const fractionOf = (positionMs: number, durationMs: number): number =>
  durationMs > 0 ? Math.max(0, Math.min(1, positionMs / durationMs)) : 0;

/**
 * Seek bar: drag (or tap) anywhere on the track; screen readers adjust it in 10 s steps. While dragging the
 * preview position is reported through `onScrub` and the seek happens on release.
 */
export function Scrubber({ positionMs, durationMs, markers = [], onScrub, onSeek, disabled }: ScrubberProps) {
  const [width, setWidth] = useState(0);
  const [dragMs, setDragMs] = useState<number | null>(null);
  const state = useRef({ width: 0, durationMs: 0, onScrub, onSeek, disabled, trackPageX: 0 });
  state.current = { ...state.current, width, durationMs, onScrub, onSeek, disabled };

  const responder = useMemo(() => {
    const at = (x: number) => {
      const { width: w, durationMs: d } = state.current;
      return w > 0 ? Math.round(Math.max(0, Math.min(1, x / w)) * d) : 0;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !state.current.disabled && state.current.durationMs > 0,
      onMoveShouldSetPanResponder: () => !state.current.disabled && state.current.durationMs > 0,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (event) => {
        // The track's position on screen: later moves are measured against it (children ignore touches).
        state.current.trackPageX = event.nativeEvent.pageX - event.nativeEvent.locationX;
        const ms = at(event.nativeEvent.locationX);
        setDragMs(ms);
        state.current.onScrub(ms);
      },
      onPanResponderMove: (_event, gesture) => {
        const ms = at(gesture.moveX - state.current.trackPageX);
        setDragMs(ms);
        state.current.onScrub(ms);
      },
      onPanResponderRelease: (_event, gesture) => {
        const ms = at((gesture.moveX || gesture.x0) - state.current.trackPageX);
        setDragMs(null);
        state.current.onScrub(null);
        state.current.onSeek(ms);
      },
      onPanResponderTerminate: () => {
        setDragMs(null);
        state.current.onScrub(null);
      },
    });
  }, []);

  const shown = dragMs ?? positionMs;
  const fraction = fractionOf(shown, durationMs);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  return (
    <View
      style={styles.hit}
      onLayout={onLayout}
      {...responder.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Playback position"
      accessibilityValue={{ text: `${formatPlaybackTime(shown)} of ${formatPlaybackTime(durationMs)}` }}
      accessibilityActions={[
        { name: 'increment', label: 'Forward 10 seconds' },
        { name: 'decrement', label: 'Back 10 seconds' },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'increment') onSeek(Math.min(durationMs, positionMs + STEP_MS));
        if (event.nativeEvent.actionName === 'decrement') onSeek(Math.max(0, positionMs - STEP_MS));
      }}
    >
      <View style={styles.track} pointerEvents="none">
        {markers.map((m, i) => (
          <View
            key={i}
            style={[
              styles.marker,
              {
                left: `${fractionOf(m.startMs, durationMs) * 100}%`,
                width: `${(fractionOf(m.endMs, durationMs) - fractionOf(m.startMs, durationMs)) * 100}%`,
              },
            ]}
          />
        ))}
        <View style={[styles.fill, { width: `${fraction * 100}%` }]} />
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.thumb,
          dragMs != null && styles.thumbActive,
          { left: Math.max(0, fraction * width - 8) },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hit: { height: 36, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.progressTrack, overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.primary },
  marker: { position: 'absolute', top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.35)' },
  thumb: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.text,
  },
  thumbActive: { transform: [{ scale: 1.3 }] },
});
