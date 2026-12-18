import type { PlaybackError, UpNext } from '@vyntrix/app-core';
import { ArrowLeft, Play, RefreshCw, RotateCcw, SkipForward } from 'lucide-react';
import { useEffect } from 'react';
import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { FocusGroup } from '../../focus/Focusable';
import { comingSoonMessage, isRetryable } from '../../player/errors';
import { Artwork } from '../../ui/Artwork';
import { Button } from '../../ui/Button';

export function SkipButton({ focusKey, label, onPress, raised }: { focusKey: string; label: string; onPress: () => void; raised: boolean }) {
  return (
    <FocusGroup className={`player-skip ${raised ? 'is-raised' : ''}`} focusKey={`${focusKey}-group`}>
      <Button focusKey={focusKey} label={label} icon={SkipForward} size="lg" onPress={onPress} testId={focusKey} />
    </FocusGroup>
  );
}

/** The next episode at the credits: countdown (autoplay on) or a plain "Next episode" offer. */
export function UpNextCard({ upNext, onPlay, onDismiss, raised }: { upNext: UpNext; onPlay: () => void; onDismiss: () => void; raised: boolean }) {
  const seconds = upNext.countdownMs === null ? null : Math.max(0, Math.ceil(upNext.countdownMs / 1000));
  const ep = upNext.episode;
  return (
    <div className={`upnext ${raised ? 'is-raised' : ''}`} data-testid="upnext" role="dialog" aria-label="Next episode">
      <div className="upnext-still">
        <Artwork imageKey={ep.still} width={500} fallbackLabel={ep.name} />
      </div>
      <div className="upnext-body">
        <div className="t-small t-muted">{seconds === null ? 'Next episode' : `Next episode in ${seconds}`}</div>
        <div className="upnext-title t-h3 t-ellipsis">{`${ep.label} · ${ep.name}`}</div>
        <FocusGroup className="row upnext-actions" focusKey="overlay-upnext" boundary={['left', 'right']}>
          <Button focusKey="overlay-upnext-play" label="Play now" icon={Play} variant="primary" onPress={onPlay} testId="upnext-play" />
          <Button focusKey="overlay-upnext-dismiss" label="Watch credits" onPress={onDismiss} testId="upnext-dismiss" />
        </FocusGroup>
      </div>
    </div>
  );
}

export function ErrorOverlay({ error, onRetry, onBack, title }: { error: PlaybackError; onRetry: () => void; onBack: () => void; title: string | null }) {
  const retry = isRetryable(error);
  useEffect(() => {
    void setFocus(retry ? 'player-error-retry' : 'player-error-back');
  }, [retry]);
  const sessions = error.streamLimit?.activeSessions ?? [];
  const coming = comingSoonMessage(error);
  return (
    <div className="player-overlay" data-testid="player-error" role="alertdialog" aria-label="Playback problem">
      <div className="player-overlay-body">
        {title ? <div className="t-body t-muted">{title}</div> : null}
        <h2 className="t-h1">{coming ? 'Coming soon' : headline(error)}</h2>
        <p className="t-body-lg t-muted">{coming ?? error.message}</p>
        {sessions.length ? (
          <ul className="player-sessions t-body">
            {sessions.map((s, i) => (
              <li key={i}>
                <strong>{s.profileName}</strong> is watching {s.titleName}
                {s.deviceName ? <span className="t-muted"> on {s.deviceName}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        <FocusGroup className="row player-overlay-actions" focusKey="player-error-actions">
          {retry ? <Button focusKey="player-error-retry" label="Try again" icon={RefreshCw} variant="primary" size="lg" onPress={onRetry} testId="player-error-retry" /> : null}
          <Button focusKey="player-error-back" label="Back" icon={ArrowLeft} size="lg" onPress={onBack} testId="player-error-back" />
        </FocusGroup>
      </div>
    </div>
  );
}

function headline(error: PlaybackError): string {
  switch (error.code) {
    case 'stream_limit_reached':
      return 'All your screens are in use';
    case 'subscription_required':
      return 'Your access has ended';
    case 'content_not_in_plan':
      return 'Not included in your access';
    case 'maturity_restricted':
      return 'Not available on this profile';
    case 'network':
      return 'Can’t reach the server';
    case 'unsupported_media':
      return 'This video can’t play on this TV';
    case 'stream_ended':
      return 'Playback stopped';
    default:
      return 'Something went wrong';
  }
}

export function EndedOverlay({
  title,
  nextLabel,
  onNext,
  onReplay,
  onBack,
}: {
  title: string;
  nextLabel: string | null;
  onNext?: () => void;
  onReplay: () => void;
  onBack: () => void;
}) {
  useEffect(() => {
    void setFocus(onNext ? 'player-ended-next' : 'player-ended-back');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="player-overlay" data-testid="player-ended">
      <div className="player-overlay-body">
        <div className="t-body t-muted">You finished</div>
        <h2 className="t-h1">{title}</h2>
        {nextLabel ? <p className="t-body-lg t-muted">{`Up next: ${nextLabel}`}</p> : null}
        <FocusGroup className="row player-overlay-actions" focusKey="player-ended-actions">
          {onNext ? <Button focusKey="player-ended-next" label="Next episode" icon={SkipForward} variant="primary" size="lg" onPress={onNext} /> : null}
          <Button focusKey="player-ended-replay" label="Watch again" icon={RotateCcw} size="lg" onPress={onReplay} />
          <Button focusKey="player-ended-back" label="Back" icon={ArrowLeft} size="lg" onPress={onBack} />
        </FocusGroup>
      </div>
    </div>
  );
}
