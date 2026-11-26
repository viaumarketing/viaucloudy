import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'About' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'About ViauCloudy'}
      description={
        'What ViauCloudy is: a streaming service you run on your own server, with apps for the web, phones, tablets and TVs.'
      }
      apis={['GET /system/info → useSystemInfo()']}
    />
  );
}
