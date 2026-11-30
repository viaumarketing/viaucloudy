import type { RowItem, TitleCard as TitleCardData } from '@viaucloudy/contracts';
import { Check } from 'lucide-react';
import { memo } from 'react';
import { Focusable } from '../../focus/Focusable';
import { Artwork } from '../../ui/Artwork';
import { ProgressBar } from '../../ui/Feedback';

export const CARD_W = 336;
export const CARD_H = 189;
export const CARD_GAP = 24;

export interface CardProps {
  item: TitleCardData & Partial<Pick<RowItem, 'rank' | 'continue'>>;
  focusKey: string;
  width?: number;
  height?: number;
  onPress: (item: CardProps['item']) => void;
  onLongPress?: (item: CardProps['item']) => void;
  onFocused?: (item: CardProps['item']) => void;
  style?: React.CSSProperties;
  testId?: string;
}

/** Accessible name of a card: title, then what the card shows visually (rank, episode, progress, My List). */
export function cardLabel(item: CardProps['item']): string {
  const parts = [item.title];
  if (item.rank) parts.unshift(`Number ${item.rank}`);
  if (item.continue?.episodeLabel) parts.push(item.continue.episodeLabel);
  const progress = item.continue?.progress ?? item.userState?.progress ?? null;
  if (progress && progress > 0) parts.push(`${Math.round(progress * 100)}% watched`);
  if (item.badge) parts.push(item.badge);
  if (item.userState?.inMyList) parts.push('in My List');
  return parts.join(', ');
}

/** A 16:9 title card (rows and grids): artwork, Top 10 rank, badge, progress, My List tick. */
export const Card = memo(function Card({
  item,
  focusKey,
  width = CARD_W,
  height = CARD_H,
  onPress,
  onLongPress,
  onFocused,
  style,
  testId,
}: CardProps) {
  const art = item.images.thumb ?? item.images.backdrop ?? item.images.poster;
  const progress = item.continue?.progress ?? null;
  const episode = item.continue?.episodeLabel?.split(' · ')[0] ?? null;
  return (
    <Focusable
      focusKey={focusKey}
      className="card ring"
      style={{ width, height, ...style }}
      onEnter={() => onPress(item)}
      onLongEnter={onLongPress ? () => onLongPress(item) : undefined}
      onFocused={onFocused ? () => onFocused(item) : undefined}
      label={cardLabel(item)}
      testId={testId}
    >
      <Artwork imageKey={art} width={width} fallbackLabel={item.title} className="card-art" />
      {item.rank ? (
        <span className="card-rank" aria-hidden="true">
          {item.rank}
        </span>
      ) : null}
      {item.badge && !item.rank ? <span className="badge badge-highlight card-badge">{item.badge}</span> : null}
      {episode ? <span className="badge card-episode">{episode}</span> : null}
      {item.userState?.inMyList && !episode ? (
        <span className="card-mylist" aria-hidden="true">
          <Check size={22} strokeWidth={3} />
        </span>
      ) : null}
      {progress !== null && progress > 0 ? <ProgressBar value={progress} className="card-progress" /> : null}
    </Focusable>
  );
});
