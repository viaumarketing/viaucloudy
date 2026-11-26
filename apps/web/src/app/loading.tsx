import { FullPageSpinner } from '@/components/ui';

/** Shown while a route segment's server part streams in. */
export default function Loading() {
  return <FullPageSpinner />;
}
