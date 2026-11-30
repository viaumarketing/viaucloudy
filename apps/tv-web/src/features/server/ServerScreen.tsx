import { ArrowLeft, LockOpen, Server } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ExitDialog, useExitOnBack } from '../../app/ExitDialog';
import { useScreenFocusStandalone } from '../../focus/standalone';
import { FocusGroup } from '../../focus/Focusable';
import { useServer } from '../../lib/server';
import { checkServerAddress, displayHost, isInsecureServerUrl, ServerAddressProblem } from '../../lib/serverAddress';
import { Button } from '../../ui/Button';
import { Spinner } from '../../ui/Feedback';
import { Logo } from '../../ui/Logo';
import { Keyboard } from '../keyboard/Keyboard';
import { TextField } from '../keyboard/TextField';
import './server.css';

const EXAMPLES = ['watch.example.com', '192.168.1.20:8080', 'nas.local:8080'];

/**
 * First launch of a build without a server baked in: the viewer types the server's address with the remote. It is
 * checked against `GET /api/v1/system/info` (https first, then http for a NAS on the home network) and remembered.
 */
export function ServerScreen() {
  const server = useServer();
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<{ checking: boolean; error: string | null }>({ checking: false, error: null });
  // An explicit http:// address on a public name: connected only when the viewer confirms (Connect again).
  const [insecure, setInsecure] = useState<{ value: string; url: string } | null>(null);
  const attempt = useRef(0);
  useScreenFocusStandalone('server-kb');
  const previous = server.previous;
  const goBack = () => {
    if (!previous) return false;
    attempt.current++;
    server.setServer(previous);
    return true;
  };
  // Back: to the server used before "Change server", else (first launch) the exit prompt.
  const { exitOpen, closeExit } = useExitOnBack(goBack);

  useEffect(() => {
    if (status.error) setStatus((s) => ({ ...s, error: null }));
    if (insecure && insecure.value !== value) setInsecure(null);
    // Typing again clears the last error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const connect = async () => {
    if (status.checking) return;
    if (insecure && insecure.value === value) {
      server.setServer(insecure.url);
      return;
    }
    const id = ++attempt.current;
    setStatus({ checking: true, error: null });
    try {
      const checked = await checkServerAddress(value, (input, init) => fetch(input, init));
      if (id !== attempt.current) return;
      if (isInsecureServerUrl(checked.url)) {
        setInsecure({ value, url: checked.url });
        setStatus({ checking: false, error: null });
      } else server.setServer(checked.url);
    } catch (error) {
      if (id !== attempt.current) return;
      const message =
        error instanceof ServerAddressProblem
          ? error.reason === 'unreachable'
            ? 'No ViauCloudy server answered there. Check the address. If it is right, the server’s owner needs to allow TV apps (CORS_ORIGINS).'
            : error.message
          : 'That address could not be checked.';
      setStatus({ checking: false, error: message });
    }
  };

  return (
    <div className="screen server-screen" data-testid="server-screen">
      <div className="server-left">
        <Logo width={300} />
        <h1 className="t-display server-title">Connect to your server</h1>
        <p className="t-body-lg t-muted server-lead">
          Enter the address you use to watch in a web browser. You only need to do this once.
        </p>
        <TextField
          label="Server address"
          value={value}
          placeholder="watch.example.com"
          error={status.error}
          testId="server-address"
        />
        <div className="server-status" aria-live="polite">
          {insecure && !status.checking ? (
            <div className="server-insecure" data-testid="insecure-warning">
              <div className="server-insecure-title t-body-lg t-danger">
                <LockOpen aria-hidden="true" size={30} />
                <strong>Not secure: your password would be sent unencrypted</strong>
              </div>
              <p className="t-body t-muted">
                {displayHost(insecure.url)} does not use https: anyone on the network between this TV and the server
                could read your password and take over your account. Use an https:// address if the server has one, or
                choose Connect again to continue.
              </p>
            </div>
          ) : null}
          {status.checking ? (
            <div className="row row-tight">
              <Spinner small />
              <span className="t-body t-muted">Checking the address…</span>
            </div>
          ) : null}
        </div>
        <div className="server-help panel">
          <div className="row row-tight t-body">
            <Server aria-hidden="true" size={32} />
            <strong>Examples</strong>
          </div>
          <ul className="t-body t-muted">
            {EXAMPLES.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          <p className="t-small t-subtle">
            Addresses without https:// use https. Only home-network addresses (like 192.168.1.20 or nas.local) also try
            http.
          </p>
        </div>
      </div>
      <FocusGroup className="server-right" focusKey="server-form">
        <Keyboard
          mode="url"
          value={value}
          onChange={setValue}
          onSubmit={() => void connect()}
          submitLabel="Connect"
          focusKey="server-kb"
        />
        <p className="t-small t-subtle server-kb-hint">Choose Connect on the keyboard when the address is complete.</p>
        {previous ? (
          <div className="server-back">
            <Button
              focusKey="server-back"
              label={`Back to ${displayHost(previous)}`}
              icon={ArrowLeft}
              variant="ghost"
              onPress={goBack}
              testId="server-back"
            />
          </div>
        ) : null}
      </FocusGroup>
      {exitOpen ? <ExitDialog onClose={closeExit} /> : null}
    </div>
  );
}
