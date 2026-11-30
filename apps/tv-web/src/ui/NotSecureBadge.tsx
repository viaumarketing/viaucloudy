import { LockOpen } from 'lucide-react';
import { useServer } from '../lib/server';
import { isInsecureServerUrl } from '../lib/serverAddress';

/**
 * "Not secure": the TV talks to its server over plain http on a public address (see `isInsecureServerUrl`), so the
 * password and the session could be read on the way. Renders nothing for https or a server on the home network.
 */
export function NotSecureBadge({ className = '' }: { className?: string }) {
  const server = useServer();
  if (!server.url || !isInsecureServerUrl(server.url)) return null;
  return (
    <div className={`row row-tight t-body t-danger not-secure ${className}`} role="note" data-testid="not-secure">
      <LockOpen aria-hidden="true" size={28} />
      <span>
        <strong>Not secure:</strong> this server doesn’t use https, so your password and session are sent unencrypted.
      </span>
    </div>
  );
}
