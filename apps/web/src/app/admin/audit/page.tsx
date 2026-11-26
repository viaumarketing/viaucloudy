import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: "Audit log" };

export default function Page() {
  return (
    <PlaceholderPage
      title={"Audit log"}
      description={"Every admin action with who, what and when; filter by action, member or target."}
      apis={["GET /admin/audit → useAdminAudit()"]}
      className="max-w-4xl px-4 py-10 sm:px-8 sm:py-12"
    />
  );
}
