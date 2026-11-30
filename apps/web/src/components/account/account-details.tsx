'use client';

import {
  errorCode,
  formatDate,
  useChangePassword,
  useSession,
  useSignOutAllDevices,
  useUpdateAccount,
} from '@viaucloudy/app-core';
import { KeyRound, LogOut, Mail, MonitorSmartphone, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useSignOutAction } from '@/components/layout/use-sign-out';
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  PasswordInput,
  useToast,
} from '@/components/ui';
import { describeError, fieldErrors } from '@/lib/errors';
import { routes } from '@/lib/routes';
import {
  collectErrors,
  PASSWORD_HINT,
  validateEmail,
  validateNewPassword,
  validatePasswordConfirmation,
} from '@/lib/validation';

const CARD = 'rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur-xl sm:p-7';
const WRONG_PASSWORD = 'That password isn’t right. Enter the password you use to sign in.';

function Row({
  icon,
  label,
  value,
  action,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4 first:pt-0 last:pb-0">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/6 text-muted ring-1 ring-border [&_svg]:size-4">
        {icon}
      </span>
      <div className="min-w-0 flex-1 basis-44">
        <dt className="text-xs font-medium text-subtle">{label}</dt>
        <dd className="text-sm font-semibold [overflow-wrap:anywhere] text-fg">{value}</dd>
      </div>
      {action}
    </div>
  );
}

/** Name, email and password of the account, each changeable in a dialog. */
export function AccountDetails() {
  const { user } = useSession();
  const [dialog, setDialog] = useState<'name' | 'email' | 'password' | null>(null);
  if (!user) return null;
  const close = (open: boolean) => !open && setDialog(null);
  return (
    <section aria-labelledby="details-title" className={CARD}>
      <h2 id="details-title" className="mb-5 font-display text-lg font-bold text-fg">
        Account details
      </h2>
      <dl className="divide-y divide-border">
        <Row
          icon={<UserRound aria-hidden="true" />}
          label="Name"
          value={user.displayName ?? <span className="font-normal text-muted">Not set</span>}
          action={
            <Button size="sm" variant="secondary" onClick={() => setDialog('name')} aria-label="Edit name">
              Edit
            </Button>
          }
        />
        <Row
          icon={<Mail aria-hidden="true" />}
          label="Email"
          value={user.email}
          action={
            <Button size="sm" variant="secondary" onClick={() => setDialog('email')}>
              Change email
            </Button>
          }
        />
        <Row
          icon={<KeyRound aria-hidden="true" />}
          label="Password"
          value={<span aria-label="Hidden">••••••••••</span>}
          action={
            <Button size="sm" variant="secondary" onClick={() => setDialog('password')}>
              Change password
            </Button>
          }
        />
      </dl>
      <p className="mt-5 text-xs text-subtle">Member since {formatDate(user.createdAt, { format: { year: 'numeric', month: 'long' } })}</p>

      <Dialog open={dialog === 'name'} onOpenChange={close}>
        <DialogContent size="sm">{dialog === 'name' && <NameForm onDone={() => setDialog(null)} />}</DialogContent>
      </Dialog>
      <Dialog open={dialog === 'email'} onOpenChange={close}>
        <DialogContent size="sm">{dialog === 'email' && <EmailForm onDone={() => setDialog(null)} />}</DialogContent>
      </Dialog>
      <Dialog open={dialog === 'password'} onOpenChange={close}>
        <DialogContent size="sm">
          {dialog === 'password' && <PasswordForm onDone={() => setDialog(null)} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function NameForm({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const update = useUpdateAccount();
  const { success } = useToast();
  const [name, setName] = useState(user?.displayName ?? '');
  const [error, setError] = useState<string | null>(null);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim();
    if (value.length > 60) return setError('Use at most 60 characters.');
    update.mutate(
      { displayName: value || null },
      {
        onSuccess: () => {
          success('Name updated');
          onDone();
        },
        onError: (err) => setError(fieldErrors(err).displayName ?? describeError(err).message),
      },
    );
  };
  return (
    <form noValidate onSubmit={onSubmit} className="grid gap-5" aria-label="Edit name">
      <DialogHeader>
        <DialogTitle>Your name</DialogTitle>
        <DialogDescription>How we greet you in emails and on your account page.</DialogDescription>
      </DialogHeader>
      <FormField label="Name" error={error}>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} autoFocus />
      </FormField>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" loading={update.isPending}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

function EmailForm({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const update = useUpdateAccount();
  const { success } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; currentPassword?: string; form?: string }>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const sameAsNow = email.trim().toLowerCase() === user?.email.toLowerCase();
    const found = collectErrors<'email' | 'currentPassword'>({
      email: validateEmail(email) ?? (sameAsNow ? 'That is already your email address.' : null),
      currentPassword: password ? null : 'Enter your current password.',
    });
    setErrors(found);
    if (found.email) return emailRef.current?.focus();
    if (found.currentPassword) return passwordRef.current?.focus();
    update.mutate(
      { email: email.trim(), currentPassword: password },
      {
        onSuccess: (updated) => {
          success('Email address changed', `We’ll use ${updated.email} from now on.`);
          onDone();
        },
        onError: (err) => {
          const code = errorCode(err);
          if (code === 'invalid_credentials') {
            setErrors({ currentPassword: WRONG_PASSWORD });
            return passwordRef.current?.focus();
          }
          if (code === 'conflict') {
            setErrors({ email: 'Another account already uses this email address.' });
            return emailRef.current?.focus();
          }
          const fields = fieldErrors(err);
          setErrors(
            fields.email || fields.currentPassword
              ? { email: fields.email, currentPassword: fields.currentPassword }
              : { form: describeError(err).message },
          );
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={onSubmit} className="grid gap-5" aria-label="Change email">
      <DialogHeader>
        <DialogTitle>Change your email</DialogTitle>
        <DialogDescription>
          You’ll sign in with the new address. We’ll let your current address ({user?.email}) know about the
          change.
        </DialogDescription>
      </DialogHeader>
      {errors.form && <Alert variant="danger">{errors.form}</Alert>}
      <FormField label="New email address" required error={errors.email}>
        <Input
          ref={emailRef}
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoFocus
        />
      </FormField>
      <FormField label="Current password" required error={errors.currentPassword}>
        <PasswordInput
          ref={passwordRef}
          name="current-password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </FormField>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" loading={update.isPending}>
          Change email
        </Button>
      </DialogFooter>
    </form>
  );
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const change = useChangePassword();
  const { success } = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  type Field = 'currentPassword' | 'newPassword' | 'confirm';
  const [errors, setErrors] = useState<Partial<Record<Field | 'form', string>>>({});
  const refs = {
    currentPassword: useRef<HTMLInputElement>(null),
    newPassword: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const found = collectErrors<Field>({
      currentPassword: current ? null : 'Enter your current password.',
      newPassword:
        validateNewPassword(next) ?? (next && next === current ? 'Choose a password you don’t use now.' : null),
      confirm: validatePasswordConfirmation(next, confirm),
    });
    setErrors(found);
    const first = (['currentPassword', 'newPassword', 'confirm'] as const).find((key) => found[key]);
    if (first) return refs[first].current?.focus();
    change.mutate(
      { currentPassword: current, newPassword: next },
      {
        onSuccess: () => {
          success('Password changed', 'Your other devices were signed out. Sign in there with the new password.');
          onDone();
        },
        onError: (err) => {
          if (errorCode(err) === 'invalid_credentials') {
            setErrors({ currentPassword: WRONG_PASSWORD });
            return refs.currentPassword.current?.focus();
          }
          const fields = fieldErrors(err);
          setErrors(
            fields.currentPassword || fields.newPassword
              ? { currentPassword: fields.currentPassword, newPassword: fields.newPassword }
              : { form: describeError(err).message },
          );
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={onSubmit} className="grid gap-5" aria-label="Change password">
      <DialogHeader>
        <DialogTitle>Change your password</DialogTitle>
        <DialogDescription>For your security, every other device is signed out afterwards.</DialogDescription>
      </DialogHeader>
      {errors.form && <Alert variant="danger">{errors.form}</Alert>}
      <FormField label="Current password" required error={errors.currentPassword}>
        <PasswordInput
          ref={refs.currentPassword}
          name="current-password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          autoFocus
        />
      </FormField>
      <FormField label="New password" required description={PASSWORD_HINT} error={errors.newPassword}>
        <PasswordInput
          ref={refs.newPassword}
          name="new-password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </FormField>
      <FormField label="Confirm new password" required error={errors.confirm}>
        <PasswordInput
          ref={refs.confirm}
          name="confirm-password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </FormField>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" loading={change.isPending}>
          Change password
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Sign out here, or everywhere else. */
export function AccountSecurity() {
  const { isKidsProfile } = useSession();
  const signOutAll = useSignOutAllDevices();
  const signOut = useSignOutAction();
  const { success, error: toastError } = useToast();
  const [confirming, setConfirming] = useState(false);
  const onConfirm = () =>
    signOutAll.mutate(undefined, {
      onSuccess: () => {
        setConfirming(false);
        success('Signed out everywhere else', 'Every other device will need to sign in again.');
      },
      onError: (err) => toastError('That didn’t work', describeError(err).message),
    });
  return (
    <section aria-labelledby="security-title" className={CARD}>
      <h2 id="security-title" className="font-display text-lg font-bold text-fg">
        Sign-in and security
      </h2>
      <p className="mt-1 text-sm text-muted">
        Lost a phone, or signed in on a friend’s TV? Sign those devices out from here.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        {!isKidsProfile && (
          <Button variant="secondary" onClick={() => setConfirming(true)} leftIcon={<MonitorSmartphone aria-hidden="true" />}>
            Sign out of all other devices
          </Button>
        )}
        <Button asChild variant="ghost">
          <Link href={routes.accountDevices}>See devices</Link>
        </Button>
        <Button variant="ghost" onClick={signOut} leftIcon={<LogOut aria-hidden="true" />}>
          Sign out here
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Sign out of all other devices?"
        description="Every TV, phone, tablet and browser except this one is signed out right away, and anything playing there stops."
        confirmLabel="Sign out other devices"
        variant="danger"
        loading={signOutAll.isPending}
        onConfirm={onConfirm}
      />
    </section>
  );
}
