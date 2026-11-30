import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PlayerScreen } from '@/components/player/player-screen';

export const metadata: Metadata = { title: 'Watch' };

/**
 * The web player: `/watch/{titleId}?episode={episodeId}&t={seconds}&from={path}` (all optional). The query is read
 * on the client (useSearchParams), so switching episodes only replaces the URL and never reloads the page.
 */
export default async function Page({ params }: { params: Promise<{ titleId: string }> }) {
  const { titleId } = await params;
  return (
    <Suspense>
      <PlayerScreen key={titleId} titleId={titleId} />
    </Suspense>
  );
}
