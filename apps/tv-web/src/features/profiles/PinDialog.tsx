import { rateLimitMessage, type SelectProfileResult } from '@viaucloudy/app-core';
import type { Profile } from '@viaucloudy/contracts';
import { Delete } from 'lucide-react';
import { useRef, useState } from 'react';
import { useRemoteKeys } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { PRIORITY } from '../../lib/remote';
import { Dialog } from '../../ui/Dialog';
import { Spinner } from '../../ui/Feedback';

const PIN_LENGTH = 4;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** The PIN pad of a locked profile: four digits (number keys on the remote work too), checked when complete. */
export function PinDialog({
  profile,
  onClose,
  onSubmit,
}: {
  profile: Profile;
  onClose: () => void;
  onSubmit: (pin: string) => Promise<SelectProfileResult>;
}) {
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [shake, setShake] = useState(0);
  const latest = useRef({ pin, checking });
  latest.current = { pin, checking };

  const check = (value: string) => {
    setChecking(true);
    onSubmit(value)
      .then((result) => {
        if (result.ok) return;
        setPin('');
        // A sign-out (or another selection) came meanwhile: it decides what is shown, nothing to report.
        if (result.reason === 'superseded') return;
        setShake((n) => n + 1);
        setMessage(
          result.reason === 'rate_limited'
            ? (rateLimitMessage(result.error, 'Too many tries. Wait a minute, then try again.') ?? 'Too many tries. Wait a minute, then try again.')
            : 'That PIN isn’t right. Try again.',
        );
      })
      .catch(() => {
        setPin('');
        setMessage('Couldn’t check the PIN. Check the connection and try again.');
      })
      .finally(() => setChecking(false));
  };

  const type = (digit: string) => {
    const { pin: current, checking: busy } = latest.current;
    if (busy || current.length >= PIN_LENGTH) return;
    const next = current + digit;
    setPin(next);
    setMessage(null);
    if (next.length === PIN_LENGTH) check(next);
  };
  const erase = () => {
    if (latest.current.checking) return;
    setPin((p) => p.slice(0, -1));
  };

  // Number keys of the remote / a keyboard.
  useRemoteKeys(
    (_key, event) => {
      if (/^[0-9]$/.test(event.key ?? '')) {
        type(event.key);
        return true;
      }
      if (event.keyCode >= 48 && event.keyCode <= 57) {
        type(String(event.keyCode - 48));
        return true;
      }
      if (event.key === 'Backspace' && latest.current.pin) {
        erase();
        return true;
      }
      return false;
    },
    { priority: PRIORITY.dialog + 1 },
  );

  return (
    <Dialog title={`Enter the PIN for ${profile.name}`} onClose={onClose} initialFocusKey="pin-1" className="pin-dialog" testId="pin-dialog">
      <div key={shake} className={`pin-dots ${shake ? 'is-shaking' : ''}`} aria-label={`${pin.length} of ${PIN_LENGTH} digits entered`} role="status">
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className={i < pin.length ? 'pin-dot is-filled' : 'pin-dot'} />
        ))}
      </div>
      <div className="pin-message" aria-live="assertive" data-testid="pin-message">
        {checking ? <Spinner small label="Checking" /> : message ? <span className="t-body t-danger">{message}</span> : <span className="t-body t-muted">This profile is locked.</span>}
      </div>
      <FocusGroup className="pin-pad" focusKey="pin-pad">
        {DIGITS.map((d) => (
          <PinKey key={d} focusKey={`pin-${d}`} label={d} onPress={() => type(d)} />
        ))}
        <PinKey focusKey="pin-cancel" label="Cancel" onPress={onClose} wide />
        <PinKey focusKey="pin-0" label="0" onPress={() => type('0')} />
        <PinKey focusKey="pin-delete" label="Delete" icon onPress={erase} />
      </FocusGroup>
    </Dialog>
  );
}

function PinKey({ focusKey, label, onPress, icon = false, wide = false }: { focusKey: string; label: string; onPress: () => void; icon?: boolean; wide?: boolean }) {
  return (
    <Focusable focusKey={focusKey} className={`pin-key ring ${wide ? 'pin-key-text' : ''}`} onEnter={onPress} label={label} testId={focusKey}>
      {icon ? <Delete aria-hidden="true" size={40} /> : label}
    </Focusable>
  );
}
