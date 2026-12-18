import { formatQuality } from '@vyntrix/app-core';
import type { PlaybackInfo, Quality } from '@vyntrix/contracts';
import { Check } from 'lucide-react';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { languageName } from '../../lib/format';
import { Spinner } from '../../ui/Feedback';

function Option({ focusKey, label, detail, selected, onPress, testId }: { focusKey: string; label: string; detail?: string | null; selected: boolean; onPress: () => void; testId?: string }) {
  return (
    <Focusable focusKey={focusKey} className={`option ${selected ? 'is-selected' : ''}`} role="radio" checked={selected} onEnter={onPress} testId={testId}>
      <span className="option-check" aria-hidden="true">
        {selected ? <Check size={30} strokeWidth={3} /> : null}
      </span>
      <span className="option-label">
        {label}
        {detail ? <span className="option-detail">{detail}</span> : null}
      </span>
    </Focusable>
  );
}

function PanelShell({ focusKey, title, switching, error, children, testId }: { focusKey: string; title: string; switching: boolean; error: string | null; children: React.ReactNode; testId: string }) {
  return (
    <div className="panel-sheet" data-testid={testId} role="dialog" aria-label={title}>
      <div className="panel-sheet-head">
        <h2 className="t-h2">{title}</h2>
        {switching ? <Spinner small label="Switching" /> : null}
      </div>
      {error ? (
        <p className="t-body t-danger" role="alert">
          {error}
        </p>
      ) : null}
      <FocusGroup focusKey={focusKey} boundary className="panel-sheet-body">
        {children}
      </FocusGroup>
      <p className="t-small t-subtle panel-sheet-hint">Back to close</p>
    </div>
  );
}

/** Audio and subtitle tracks of the stream (text subtitles switch without reloading; image subtitles are burned in). */
export function TracksPanel({
  info,
  selectedAudioIndex,
  selectedSubtitleId,
  switching,
  error,
  onAudio,
  onSubtitle,
}: {
  info: PlaybackInfo;
  selectedAudioIndex: number | null;
  selectedSubtitleId: string | null;
  switching: boolean;
  error: string | null;
  onAudio: (index: number) => void;
  onSubtitle: (id: string | null) => void;
}) {
  return (
    <PanelShell focusKey="panel-tracks" title="Audio & subtitles" switching={switching} error={error} testId="panel-tracks">
      <div className="panel-columns">
        <div className="panel-column">
          <h3 className="t-body t-muted panel-col-title">Audio</h3>
          {info.audioTracks.map((track) => (
            <Option
              key={track.index}
              focusKey={`audio-${track.index}`}
              label={track.label || languageName(track.language)}
              selected={track.index === selectedAudioIndex}
              onPress={() => onAudio(track.index)}
              testId={`audio-${track.index}`}
            />
          ))}
        </div>
        <div className="panel-column">
          <h3 className="t-body t-muted panel-col-title">Subtitles</h3>
          <Option focusKey="subtitle-off" label="Off" selected={selectedSubtitleId === null} onPress={() => onSubtitle(null)} testId="subtitle-off" />
          {info.subtitleTracks.map((track) => (
            <Option
              key={track.id}
              focusKey={`subtitle-${track.id}`}
              label={track.label || languageName(track.language)}
              detail={[track.isHearingImpaired ? 'SDH' : null, track.isForced ? 'Forced' : null].filter(Boolean).join(' · ') || null}
              selected={track.id === selectedSubtitleId}
              onPress={() => onSubtitle(track.id)}
              testId={`subtitle-${track.id}`}
            />
          ))}
        </div>
      </div>
    </PanelShell>
  );
}

/** The title's qualities up to the plan's; the best one is the default. */
export function QualityPanel({
  options,
  playing,
  chosen,
  switching,
  error,
  onSelect,
}: {
  options: Quality[];
  playing: Quality;
  chosen: Quality | null;
  switching: boolean;
  error: string | null;
  onSelect: (quality: Quality) => void;
}) {
  const current = chosen ?? options[0] ?? playing;
  return (
    <PanelShell focusKey="panel-quality" title="Quality" switching={switching} error={error} testId="panel-quality">
      <div className="panel-column">
        {options.map((q, i) => (
          <Option
            key={q}
            focusKey={`quality-${q}`}
            label={formatQuality(q, 'long')}
            detail={[i === 0 ? 'Best available' : null, q === playing ? 'Playing now' : null].filter(Boolean).join(' · ') || null}
            selected={q === current}
            onPress={() => onSelect(q)}
            testId={`quality-${q}`}
          />
        ))}
        <p className="t-small t-subtle panel-note">Lower qualities use less bandwidth. Your access level sets the highest.</p>
      </div>
    </PanelShell>
  );
}
