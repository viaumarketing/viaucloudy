'use client';

import { Alert } from '@/components/ui/alert';
import { useBrandName } from '@/lib/brand';
import { NOTICE_MESSAGES, type Notice } from '@/lib/routes';

/** Friendly explanation of why the user landed here (from a guard redirect's `?notice=`). */
export function NoticeBanner({
  notice,
  className,
}: {
  notice: Notice | null | undefined;
  className?: string;
}) {
  const brandName = useBrandName();
  if (!notice) return null;
  const message = NOTICE_MESSAGES[notice];
  // The welcome greets with the server's own name (a NAS owner's brand), not the build-time one.
  const title = notice === 'welcome' ? `Welcome to ${brandName}` : message.title;
  const variant = notice === 'session_expired' ? 'warning' : notice === 'welcome' ? 'success' : 'info';
  return (
    <Alert variant={variant} title={title} className={className}>
      {message.body}
    </Alert>
  );
}
