import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Libraries' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Libraries'}
      description={
        'Movie and TV libraries with scan status, counts and sizes; add a library with the folder picker; scan now.'
      }
      apis={[
        'GET /admin/libraries → useLibraries()',
        'POST /admin/libraries → useCreateLibrary()',
        'GET /admin/fs/browse → useFolderBrowser()',
        'POST /admin/libraries/{id}/scan → useScanLibrary()',
      ]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
