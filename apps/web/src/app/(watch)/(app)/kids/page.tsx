import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: "Kids" };

export default function Page() {
  return (
    <PlaceholderPage
      title={"Kids"}
      description={"A bright, simplified home for kids profiles: big artwork, kid-safe rows only."}
      apis={["GET /catalog/home → useHome() (kids rows for kids profiles)"]}
      className="pt-28 sm:pt-32"
    />
  );
}
