import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Watch' };

export default async function Page({ params }: { params: Promise<{ titleId: string }> }) {
  const { titleId } = await params;
  return (
    <PlaceholderPage
      title={'Player'}
      description={
        'Full-screen player: HLS / direct play, resume, audio and subtitle tracks, skip intro, next-episode countdown.'
      }
      apis={[
        'POST /playback/start → usePlayback()',
        'POST /playback/{id}/progress | /stop | /switch',
        'createVideoElementAdapter() + detectWebCapabilities() from @viaucloudy/app-core/web',
      ]}
      className="grid min-h-dvh place-content-center text-center [&>div]:items-center"
    >
      <p className="text-sm text-subtle">
        titleId: <code className="font-mono text-muted">{titleId}</code>
      </p>
    </PlaceholderPage>
  );
}
