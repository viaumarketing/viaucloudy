import { formatMaturity, formatRuntime, useApi, useDebouncedValue } from '@viaucloudy/app-core';
import type { TitleCard } from '@viaucloudy/contracts';
import { memo, useState } from 'react';
import { metaLine, seasonsLabel } from '../../lib/format';
import { Skeleton } from '../../ui/Feedback';

/**
 * The full-screen art behind the hero, cross-faded when it changes. Changes are debounced so that moving quickly
 * along a row does not download every backdrop on the way.
 */
export const HeroBackdrop = memo(function HeroBackdrop({ imageKey, width = 1280 }: { imageKey: string | null; width?: number }) {
  const api = useApi();
  const settled = useDebouncedValue(imageKey, 300);
  const src = api.image(settled, width);
  const [layers, setLayers] = useState<{ shown: string | null; loading: string | null }>({ shown: null, loading: null });
  if (src !== layers.loading && src !== layers.shown) setLayers((l) => ({ ...l, loading: src }));
  return (
    <div className="hero-backdrop" aria-hidden="true">
      {layers.shown ? <img key={layers.shown} src={layers.shown} alt="" className="hero-img is-shown" /> : null}
      {layers.loading && layers.loading !== layers.shown ? (
        <img
          key={layers.loading}
          src={layers.loading}
          alt=""
          className="hero-img is-entering"
          onLoad={() => setLayers((l) => (l.loading === layers.loading ? { shown: l.loading, loading: null } : l))}
          onError={() => setLayers((l) => ({ ...l, loading: null }))}
        />
      ) : null}
      <div className="hero-shade-side" />
      <div className="hero-shade-bottom" />
    </div>
  );
});

/** "2021 · PG-13 · 1h 52m · Drama" for a card or title. */
export function titleMeta(title: Pick<TitleCard, 'year' | 'maturityLevel' | 'contentRating' | 'runtimeMinutes' | 'seasonCount' | 'type' | 'genres'>, genres = 2): string {
  return metaLine([
    title.year,
    formatMaturity(title.maturityLevel, title.contentRating),
    title.type === 'show' ? seasonsLabel(title.seasonCount) : title.runtimeMinutes ? formatRuntime(title.runtimeMinutes) : null,
    title.genres.slice(0, genres).join(', ') || null,
  ]);
}

/** Title logo (or the name), the meta line and the synopsis of the hero. */
export function HeroDetails({
  title,
  overview,
  tagline,
  big = false,
  pendingOverview = false,
}: {
  title: TitleCard;
  overview?: string | null;
  tagline?: string | null;
  big?: boolean;
  pendingOverview?: boolean;
}) {
  const api = useApi();
  const logo = api.image(title.images.logo, 780);
  const [logoFailed, setLogoFailed] = useState<string | null>(null);
  const showLogo = logo && logoFailed !== logo;
  return (
    <div className={`hero-details ${big ? 'is-big' : ''}`}>
      {showLogo ? (
        <img
          className="hero-logo"
          src={logo}
          alt={title.title}
          onError={() => setLogoFailed(logo)}
          draggable={false}
        />
      ) : (
        <h1 className={big ? 't-display hero-name' : 't-h1 hero-name'}>{title.title}</h1>
      )}
      {showLogo ? <h1 className="visually-hidden">{title.title}</h1> : null}
      <div className="hero-meta t-body">
        {title.badge ? <span className="badge badge-highlight">{title.badge}</span> : null}
        <span>{titleMeta(title)}</span>
      </div>
      {tagline && big ? <div className="hero-tagline t-body-lg">{tagline}</div> : null}
      {overview ? (
        <p className={`hero-overview t-body-lg ${big ? 't-clamp-3' : 't-clamp-2'}`}>{overview}</p>
      ) : pendingOverview ? (
        <div className="hero-overview">
          <Skeleton width={820} height={30} />
          <Skeleton width={640} height={30} style={{ marginTop: 14 }} />
        </div>
      ) : null}
    </div>
  );
}
