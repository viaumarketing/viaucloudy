import { useDeviceCodeSignIn, useSystemInfo, type DeviceCodeState } from '@viaucloudy/app-core';
import { Mail, QrCode, RefreshCw, Server } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { FocusGroup } from '../../focus/Focusable';
import { codeCharacters, displayUrl, formatCountdown } from '../../lib/format';
import { useServer } from '../../lib/server';
import { Button } from '../../ui/Button';
import { Skeleton, Spinner } from '../../ui/Feedback';
import { Logo } from '../../ui/Logo';
import { NotSecureBadge } from '../../ui/NotSecureBadge';
import { QRCode } from '../../ui/QRCode';
import './auth.css';

/** A code that expires while nobody looks is replaced this many times before the screen asks. */
const AUTO_REFRESHES = 3;

/**
 * TV sign-in with a code (device authorization): the viewer opens the activation page on a phone or computer (typed,
 * or by scanning the QR code), signs in there and enters the code; this screen polls until the code is approved
 * (honouring `slow_down`), then the session signs in. Expired codes are replaced automatically a few times; after
 * that, or when the request was declined, the viewer asks for a new one.
 */
export function DeviceCodeScreen() {
  const router = useRouter();
  const server = useServer();
  const info = useSystemInfo();
  const { state, start } = useDeviceCodeSignIn();
  const refreshes = useRef(0);

  useEffect(() => {
    if (state.status === 'expired' && refreshes.current < AUTO_REFRESHES) {
      refreshes.current += 1;
      void start();
    }
  }, [state.status, start]);

  const stuck = state.status === 'expired' || state.status === 'denied' || state.status === 'error';
  // A code that can no longer be used moves focus to "Get a new code"; once a new code shows, that button is gone.
  useScreenFocus(stuck ? 'new-code' : 'email-sign-in', true, stuck ? 'stuck' : 'code');

  const newCode = () => {
    refreshes.current = 0;
    void start();
  };

  const pending = state.status === 'pending' ? state : null;
  const activationUrl = info.data?.activationUrl ?? pending?.code.verificationUrl ?? null;
  const qrValue = pending?.code.verificationUrlComplete ?? null;

  return (
    <div className="screen auth-screen" data-testid="device-code-screen">
      <Logo width={300} />
      <div className="code-body">
        <div className="code-steps">
          <h1 className="t-display">{`Sign in to ${info.data?.name ?? 'ViauCloudy'}`}</h1>
          <p className="t-body-lg t-muted code-lead">Use your phone or computer — no typing on the TV.</p>
          <NotSecureBadge />

          <Step number={1} label="On your phone or computer, go to">
            {activationUrl ? (
              <div className="code-url" data-testid="activation-url">
                {displayUrl(activationUrl)}
              </div>
            ) : (
              <Skeleton width={560} height={56} />
            )}
          </Step>

          <Step number={2} label="Sign in and enter this code">
            <CodeDisplay state={state} />
          </Step>

          <div className="code-status" aria-live="polite" data-testid="code-status">
            <StatusLine state={state} />
          </div>
        </div>

        <div className="code-qr panel">
          {qrValue ? (
            <QRCode value={qrValue} size={360} label="QR code that opens the activation page with the code filled in" />
          ) : stuck ? (
            // No code to scan (expired, declined): a still placeholder, not a loading shimmer.
            <div className="code-empty code-empty-qr" aria-hidden="true">
              <QrCode size={120} strokeWidth={1.5} />
            </div>
          ) : (
            <Skeleton width={360} height={360} radius={16} />
          )}
          <p className="t-body t-muted">Or scan with your phone’s camera to open the page with the code filled in.</p>
        </div>
      </div>

      <FocusGroup className="row auth-actions" focusKey="code-actions">
        {stuck ? (
          <Button focusKey="new-code" label="Get a new code" icon={RefreshCw} variant="primary" size="lg" onPress={newCode} testId="new-code" />
        ) : null}
        <Button
          focusKey="email-sign-in"
          label="Sign in with email"
          icon={Mail}
          size="lg"
          onPress={() => router.push('/sign-in/email')}
          testId="email-sign-in"
        />
        {server.fixed ? null : (
          <Button label="Change server" icon={Server} variant="ghost" size="lg" onPress={server.forget} testId="change-server" />
        )}
      </FocusGroup>
    </div>
  );
}

function Step({ number, label, children }: { number: number; label: string; children: React.ReactNode }) {
  return (
    <div className="code-step">
      <div className="code-step-number" aria-hidden="true">
        {number}
      </div>
      <div className="code-step-body">
        <div className="t-body-lg t-muted">{label}</div>
        {children}
      </div>
    </div>
  );
}

function CodeDisplay({ state }: { state: DeviceCodeState }) {
  if (state.status === 'expired' || state.status === 'denied' || state.status === 'error')
    return (
      <div className="code-empty code-empty-chars t-body-lg t-muted" data-testid="user-code-none">
        Choose Get a new code below
      </div>
    );
  if (state.status !== 'pending') return <Skeleton width={700} height={112} radius={16} />;
  const code = state.code.userCode;
  return (
    <div className="code-chars" role="img" aria-label={`Code ${code.split('').join(' ')}`} data-testid="user-code" data-code={code}>
      {codeCharacters(code).map((char, index) =>
        char === '-' ? (
          <span key={`sep-${index}`} className="code-sep" />
        ) : (
          <span key={`${char}-${index}`} className="code-char">
            {char}
          </span>
        ),
      )}
    </div>
  );
}

function StatusLine({ state }: { state: DeviceCodeState }) {
  const remaining = useRemaining(state.status === 'pending' ? state.expiresAt : null);
  switch (state.status) {
    case 'idle':
    case 'requesting':
      return <span className="t-body t-muted">Getting a code…</span>;
    case 'pending':
      return (
        <div className="row row-tight">
          <Spinner small label="Waiting" />
          <span className="t-body t-muted">{`Waiting for you to enter the code · expires in ${formatCountdown(remaining)}`}</span>
        </div>
      );
    case 'approved':
      return (
        <div className="row row-tight">
          <Spinner small label="Signing in" />
          <span className="t-body t-success">Approved — signing you in…</span>
        </div>
      );
    case 'expired':
      return <span className="t-body t-warning">This code expired. Get a new code to try again.</span>;
    case 'denied':
      return <span className="t-body t-danger">The sign-in was declined on the activation page.</span>;
    case 'error':
      return <span className="t-body t-danger">Couldn’t get a code from the server. Check the connection and try again.</span>;
  }
}

/** Time left on the code, re-rendered every second (read at render: a new code never shows more than it has). */
function useRemaining(expiresAt: number | null): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (expiresAt == null) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return expiresAt == null ? 0 : expiresAt - Date.now();
}
