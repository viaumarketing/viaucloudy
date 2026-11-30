import { isApiError, rateLimitMessage, useSignIn } from '@viaucloudy/app-core';
import { Eye, EyeOff, LogIn, QrCode } from 'lucide-react';
import { useState } from 'react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { maskPassword } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Spinner } from '../../ui/Feedback';
import { Logo } from '../../ui/Logo';
import { NotSecureBadge } from '../../ui/NotSecureBadge';
import { Keyboard } from '../keyboard/Keyboard';
import './auth.css';

/** What went wrong signing in, in the viewer's words. Pure (unit tested). */
export function signInErrorMessage(error: unknown): string {
  if (isApiError(error, 'invalid_credentials')) return 'That email and password don’t match. Check both and try again.';
  if (isApiError(error, 'account_disabled')) return 'This account has been disabled. Contact the service’s support.';
  if (isApiError(error, 'rate_limited')) return rateLimitMessage(error, 'Too many attempts. Wait a minute, then try again.') ?? 'Too many attempts. Wait a minute, then try again.';
  if (isApiError(error, 'validation_failed')) return 'Enter a valid email address and your password.';
  if (!isApiError(error)) return 'Can’t reach the server. Check the connection and try again.';
  return 'Signing in didn’t work. Try again in a moment.';
}

type Field = 'email' | 'password';

/**
 * Sign in with email and password, typed with the on-screen keyboard (or a USB / Bluetooth keyboard). The
 * secondary way in: the code sign-in needs no typing on the TV.
 */
export function EmailSignInScreen() {
  const router = useRouter();
  const signIn = useSignIn();
  const [field, setField] = useState<Field>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useScreenFocus('email-kb');

  const submit = () => {
    if (signIn.isPending) return;
    if (!email.includes('@')) {
      setField('email');
      setError('Enter the email address of your account.');
      return;
    }
    if (!password) {
      setField('password');
      setError('Enter your password.');
      return;
    }
    setError(null);
    signIn.mutate({ email: email.trim(), password }, { onError: (failure) => setError(signInErrorMessage(failure)) });
  };

  const onKeyboardSubmit = () => {
    if (field === 'email') {
      setField('password');
      setError(null);
    } else submit();
  };

  const value = field === 'email' ? email : password;
  const setValue = (next: string) => {
    setError(null);
    if (field === 'email') setEmail(next);
    else setPassword(next);
  };

  return (
    <div className="screen auth-screen" data-testid="email-sign-in-screen">
      <Logo width={300} />
      <div className="email-body">
        <FocusGroup className="email-fields" focusKey="email-fields">
          <h1 className="t-display">Sign in with email</h1>
          <NotSecureBadge />
          <FieldRow
            focusKey="field-email"
            label="Email"
            value={email}
            placeholder="you@example.com"
            active={field === 'email'}
            onSelect={() => setField('email')}
            testId="field-email"
          />
          <FieldRow
            focusKey="field-password"
            label="Password"
            value={reveal ? password : maskPassword(password)}
            placeholder="Your password"
            active={field === 'password'}
            onSelect={() => setField('password')}
            testId="field-password"
          />
          <div className="email-error" aria-live="assertive" data-testid="sign-in-error">
            {error ? <span className="t-body t-danger">{error}</span> : null}
            {signIn.isPending ? (
              <div className="row row-tight">
                <Spinner small label="Signing in" />
                <span className="t-body t-muted">Signing in…</span>
              </div>
            ) : null}
          </div>
          <FocusGroup className="row" focusKey="email-actions">
            <Button
              focusKey="email-submit"
              label={signIn.isPending ? 'Signing in…' : 'Sign in'}
              icon={LogIn}
              variant="primary"
              size="lg"
              disabled={signIn.isPending}
              onPress={submit}
              testId="email-submit"
            />
            <Button
              label={reveal ? 'Hide password' : 'Show password'}
              icon={reveal ? EyeOff : Eye}
              size="lg"
              onPress={() => setReveal((r) => !r)}
              pressed={reveal}
            />
            <Button label="Use a code instead" icon={QrCode} variant="ghost" size="lg" onPress={() => router.back()} />
          </FocusGroup>
          <p className="t-small t-subtle email-hint">Forgot your password? Reset it on the website, then sign in here.</p>
        </FocusGroup>
        <div>
          <Keyboard
            mode={field === 'email' ? 'email' : 'password'}
            value={value}
            onChange={setValue}
            onSubmit={onKeyboardSubmit}
            submitLabel={field === 'email' ? 'Next' : 'Sign in'}
            focusKey="email-kb"
          />
        </div>
      </div>
    </div>
  );
}

function FieldRow({
  focusKey,
  label,
  value,
  placeholder,
  active,
  onSelect,
  testId,
}: {
  focusKey: string;
  label: string;
  value: string;
  placeholder: string;
  active: boolean;
  onSelect: () => void;
  testId: string;
}) {
  return (
    <Focusable
      focusKey={focusKey}
      className={`field-row ring ${active ? 'is-active' : ''}`}
      onEnter={onSelect}
      label={`${label}: ${value || 'empty'}${active ? ', typing here' : ''}`}
      testId={testId}
    >
      <div className="t-small t-muted field-row-label">{label}</div>
      <div className="field-row-value">
        {value ? <span>{value}</span> : null}
        {active ? <span className="text-field-caret" aria-hidden="true" /> : null}
        {value ? null : <span className="t-subtle">{placeholder}</span>}
      </div>
    </Focusable>
  );
}
