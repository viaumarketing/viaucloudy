'use client';

import type { Profile } from '@viaucloudy/contracts';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  Avatar,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { routes } from '@/lib/routes';

export const PIN_LENGTH = 4;

/**
 * `error`: the request failed for another reason (network, server) — the caller has reported it. `superseded`: a
 * sign-out (or another selection) came while the PIN was checked; it decides what is shown, nothing to report.
 */
export type PinOutcome = 'ok' | 'invalid_pin' | 'rate_limited' | 'pin_required' | 'error' | 'superseded';
/** A failed outcome with the text to show (e.g. the server's 429: which limit, and how long to wait). */
export type PinFailure = { outcome: Exclude<PinOutcome, 'ok' | 'superseded'>; message: string };

export interface PinDialogProps {
  profile: Profile | null;
  onOpenChange: (open: boolean) => void;
  /** Tries the PIN; resolves the outcome (`ok` closes the dialog via navigation by the caller). */
  onSubmit: (pin: string) => Promise<PinOutcome | PinFailure>;
}

const MESSAGES: Record<Exclude<PinOutcome, 'ok' | 'superseded'>, string> = {
  invalid_pin: 'That PIN is not right. Try again.',
  pin_required: 'Enter the 4-digit PIN.',
  rate_limited: 'Too many wrong PINs. Try again later.',
  error: 'Something went wrong. Try again.',
};

/** "Enter your PIN" for a locked profile: one numeric field shown as four boxes, submits on the 4th digit. */
export function PinDialog({ profile, onOpenChange, onSubmit }: PinDialogProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const errorId = `${inputId}-error`;

  useEffect(() => {
    if (!profile) return;
    setPin('');
    setError(null);
  }, [profile]);

  const submit = async (value: string) => {
    if (value.length !== PIN_LENGTH || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onSubmit(value);
      if (result === 'superseded') setPin('');
      else if (result !== 'ok') {
        setError(typeof result === 'string' ? MESSAGES[result] : result.message);
        setPin('');
        inputRef.current?.focus();
      }
    } catch {
      setError(MESSAGES.error);
      setPin('');
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const onChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, PIN_LENGTH);
    setPin(digits);
    if (error) setError(null);
    if (digits.length === PIN_LENGTH) void submit(digits);
  };

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(pin);
  };

  return (
    <Dialog open={profile !== null} onOpenChange={onOpenChange}>
      <DialogContent
        size="sm"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {profile && (
          <form onSubmit={onFormSubmit} className="flex flex-col items-center gap-5 text-center">
            <Avatar src={profile.avatarUrl} name={profile.name} size="lg" decorative />
            <DialogHeader className="mb-0 items-center pr-0">
              <DialogTitle className="flex items-center gap-2">
                <Lock className="size-4 text-muted" aria-hidden="true" />
                Profile lock is on
              </DialogTitle>
              <DialogDescription>Enter the PIN to open {profile.name}’s profile.</DialogDescription>
            </DialogHeader>
            <label htmlFor={inputId} className="sr-only">
              4-digit PIN for {profile.name}
            </label>
            <div className="relative" onClick={() => inputRef.current?.focus()}>
              <input
                ref={inputRef}
                id={inputId}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]*"
                maxLength={PIN_LENGTH}
                value={pin}
                onChange={(e) => onChange(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                // Read-only (not disabled) while checking: a disabled input drops focus, and the next try
                // would need a click first.
                readOnly={busy}
                aria-busy={busy || undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className="absolute inset-0 z-10 size-full cursor-text opacity-0"
              />
              <div className="flex gap-3" aria-hidden="true">
                {Array.from({ length: PIN_LENGTH }, (_, i) => {
                  const filled = i < pin.length;
                  const active = i === Math.min(pin.length, PIN_LENGTH - 1);
                  return (
                    <span
                      key={i}
                      className={cn(
                        'flex size-14 items-center justify-center rounded-lg border-2 bg-white/[0.04] transition-colors',
                        error ? 'border-danger/70' : 'border-border-strong',
                        focused && active && 'border-primary',
                      )}
                    >
                      {filled && <span className="size-3 rounded-full bg-fg" />}
                    </span>
                  );
                })}
              </div>
            </div>
            <p
              id={errorId}
              role="alert"
              className={cn('min-h-5 text-sm font-medium text-danger', !error && 'invisible')}
            >
              {error}
            </p>
            <div className="flex w-full flex-col gap-2">
              <Button type="submit" fullWidth loading={busy} disabled={pin.length !== PIN_LENGTH}>
                Unlock
              </Button>
              <Link
                href={routes.accountProfiles}
                className="focus-ring rounded text-xs text-muted hover:text-fg"
              >
                Forgot the PIN? Reset it in Account → Profiles.
              </Link>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
