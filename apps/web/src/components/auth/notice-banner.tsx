import { Alert } from '@/components/ui/alert';
import { NOTICE_MESSAGES, type Notice } from '@/lib/routes';

/** Friendly explanation of why the user landed here (from a guard redirect's `?notice=`). */
export function NoticeBanner({
  notice,
  className,
}: {
  notice: Notice | null | undefined;
  className?: string;
}) {
  if (!notice) return null;
  const message = NOTICE_MESSAGES[notice];
  const variant = notice === 'session_expired' ? 'warning' : notice === 'welcome' ? 'success' : 'info';
  return (
    <Alert variant={variant} title={message.title} className={className}>
      {message.body}
    </Alert>
  );
}
