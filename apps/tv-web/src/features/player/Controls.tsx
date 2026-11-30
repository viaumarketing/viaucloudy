import { formatPlaybackTime, formatRemainingTime, useApi, type PlaybackSnapshot } from '@viaucloudy/app-core';
import type { PlaybackInfo } from '@viaucloudy/contracts';
import { Gauge, Pause, Play, RotateCcw, RotateCw, SkipForward, Subtitles } from 'lucide-react';
import { useState } from 'react';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { formatSeekDelta, type SeekPreview } from '../../player/seek';
import { Button } from '../../ui/Button';
import type { Panel } from './PlayerScreen';

/** Title (logo) and episode at the top while the controls show. */
export function TopBar({ info }: { info: PlaybackInfo }) {
  const api = useApi();
  const logo = api.image(info.title.logo, 500);
  const [failed, setFailed] = useState(false);
  return (
    <div className="player-top" data-testid="player-top">
      {logo && !failed ? (
        <img className="player-logo" src={logo} alt={info.title.title} onError={() => setFailed(true)} />
      ) : (
        <div className="t-h2">{info.title.title}</div>
      )}
      {info.episode ? (
        <div className="player-episode t-body-lg">
          <strong>{info.episode.label}</strong> · {info.episode.name}
        </div>
      ) : null}
    </div>
  );
}

/** Seek bar (with the intro marked and the seek preview) and the transport / track buttons. */
export function ControlsBar({
  state,
  positionMs,
  seek,
  showButtons,
  playing,
  canChooseQuality,
  onTogglePlay,
  onSeekBy,
  onOpenPanel,
  onNext,
  onSurfaceFocus,
}: {
  state: PlaybackSnapshot;
  positionMs: number;
  seek: SeekPreview | null;
  showButtons: boolean;
  playing: boolean;
  canChooseQuality: boolean;
  onTogglePlay: () => void;
  onSeekBy: (ms: number) => void;
  onOpenPanel: (panel: Exclude<Panel, null>) => void;
  onNext: () => void;
  onSurfaceFocus: () => void;
}) {
  const info = state.info!;
  const duration = state.durationMs || info.durationMs;
  const fraction = (ms: number) => (duration > 0 ? Math.max(0, Math.min(1, ms / duration)) : 0);
  const played = fraction(state.positionMs);
  const preview = fraction(positionMs);
  const intro =
    info.markers.introStartMs != null && info.markers.introEndMs != null && duration > 0
      ? { left: fraction(info.markers.introStartMs), width: fraction(info.markers.introEndMs) - fraction(info.markers.introStartMs) }
      : null;
  const hasTracks = info.audioTracks.length > 1 || info.subtitleTracks.length > 0;
  return (
    <div className={`player-bottom ${showButtons ? '' : 'is-slim'}`} data-testid="player-controls">
      <Focusable
        focusKey="player-seek"
        className="seek ring"
        role="slider"
        label={`Timeline, ${formatPlaybackTime(positionMs)} of ${formatPlaybackTime(duration)}. Left and right to seek.`}
        disabled={!showButtons}
        onFocused={onSurfaceFocus}
        testId="player-seek"
      >
        {seek ? (
          <div className="seek-bubble" style={{ left: `${preview * 100}%` }} data-testid="seek-preview">
            <strong>{formatPlaybackTime(seek.targetMs)}</strong>
            <span>{formatSeekDelta(seek.targetMs, state.positionMs)}</span>
          </div>
        ) : null}
        <div className="seek-track">
          {intro ? <span className="seek-intro" style={{ left: `${intro.left * 100}%`, width: `${intro.width * 100}%` }} /> : null}
          <span className="seek-played" style={{ transform: `scaleX(${played})` }} />
          {seek ? <span className="seek-preview" style={{ transform: `scaleX(${preview})` }} /> : null}
          <span className="seek-thumb" style={{ left: `${preview * 100}%` }} />
        </div>
        <div className="seek-times t-body">
          <span data-testid="player-position">{formatPlaybackTime(positionMs, { withHours: duration >= 3_600_000 })}</span>
          <span className="t-muted">{formatRemainingTime(positionMs, duration)}</span>
        </div>
      </Focusable>
      {showButtons ? (
        <FocusGroup className="player-buttons" focusKey="player-buttons" preferredChildFocusKey="player-play">
          <div className="row">
            <Button focusKey="player-rw" label="Back 10 seconds" icon={RotateCcw} iconOnly onPress={() => onSeekBy(-10_000)} onFocused={onSurfaceFocus} />
            <Button
              focusKey="player-play"
              label={playing ? 'Pause' : 'Play'}
              icon={playing ? Pause : Play}
              iconOnly
              size="lg"
              variant="primary"
              onPress={onTogglePlay}
              onFocused={onSurfaceFocus}
              testId="player-play"
            />
            <Button focusKey="player-ff" label="Forward 10 seconds" icon={RotateCw} iconOnly onPress={() => onSeekBy(10_000)} onFocused={onSurfaceFocus} />
          </div>
          <div className="row">
            {hasTracks ? (
              <Button
                focusKey="player-tracks"
                label="Audio & subtitles"
                icon={Subtitles}
                onPress={() => onOpenPanel('tracks')}
                onFocused={onSurfaceFocus}
                testId="player-tracks"
              />
            ) : null}
            {canChooseQuality ? (
              <Button
                focusKey="player-quality"
                label="Quality"
                icon={Gauge}
                onPress={() => onOpenPanel('quality')}
                onFocused={onSurfaceFocus}
                testId="player-quality"
              />
            ) : null}
            {state.nextEpisode ? (
              <Button focusKey="player-next" label="Next episode" icon={SkipForward} onPress={onNext} onFocused={onSurfaceFocus} testId="player-next" />
            ) : null}
          </div>
        </FocusGroup>
      ) : null}
    </div>
  );
}
