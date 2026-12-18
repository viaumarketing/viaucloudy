import type { Metadata } from 'next';
import { InviteView } from '@/components/access/invite-view';
import { isInviteCode } from '@/components/access/invite-code';
import { getServerBrandName } from '@/lib/brand-server';

export async function generateMetadata(): Promise<Metadata> {
  const brandName = await getServerBrandName();
  return { title: `You’re invited to ${brandName}`, robots: { index: false, follow: false } };
}

/** An invite link from the admin dashboard (`${publicUrl}/invite/<code>`). */
export default async function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let decoded: string | null = null;
  try {
    decoded = decodeURIComponent(code);
  } catch {
    decoded = null;
  }
  return <InviteView code={isInviteCode(decoded) ? decoded : null} />;
}
