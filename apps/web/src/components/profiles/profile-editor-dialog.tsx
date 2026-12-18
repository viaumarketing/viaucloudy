'use client';

import {
  formatMaturityLevel,
  isApiError,
  useCreateProfile,
  useDeleteProfile,
  useProfiles,
  useSetProfilePin,
  useUpdateProfile,
} from '@vyntrix/app-core';
import {
  KIDS_DEFAULT_MATURITY,
  MATURITY_LEVELS,
  PROFILE_NAME_MAX_LENGTH,
  type MaturityLevel,
  type Profile,
} from '@vyntrix/contracts';
import { Lock, LockOpen, Trash } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Alert,
  Avatar,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  PasswordInput,
  Select,
  Switch,
  useToast,
} from '@/components/ui';
import { describeError } from '@/lib/errors';
import { AvatarPicker } from './avatar-picker';

const KIDS_MAX: MaturityLevel = 7;
const DEFAULT_ADULT: MaturityLevel = 18;

/** Levels above `ceiling` are disabled (a restricted session may only lower its own level). */
const maturityOptions = (isKids: boolean, ceiling: number = DEFAULT_ADULT) =>
  MATURITY_LEVELS.map((level) => ({
    value: String(level),
    label: formatMaturityLevel(level),
    disabled: (isKids && level > KIDS_MAX) || level > ceiling,
  }));

export type ProfileEditorTarget = { mode: 'create' } | { mode: 'edit'; profile: Profile };

export interface ProfileEditorDialogProps {
  target: ProfileEditorTarget | null;
  onOpenChange: (open: boolean) => void;
  /** Deleting is offered when the account has more than one profile. */
  canDelete: boolean;
  /**
   * The session is on a restricted profile (kids, or below 18+), editing itself: the API only lets it personalise
   * the profile (name, avatar) and tighten its limits, so turning kids mode off, raising the rating, the PIN lock
   * and deleting are not offered.
   */
  restricted?: boolean;
}

interface Draft {
  name: string;
  avatar: string | undefined;
  isKids: boolean;
  maturityLevel: MaturityLevel;
}

const draftFor = (target: ProfileEditorTarget | null): Draft =>
  target?.mode === 'edit'
    ? {
        name: target.profile.name,
        avatar: target.profile.avatar,
        isKids: target.profile.isKids,
        maturityLevel: (MATURITY_LEVELS as readonly number[]).includes(target.profile.maturityLevel)
          ? (target.profile.maturityLevel as MaturityLevel)
          : DEFAULT_ADULT,
      }
    : { name: '', avatar: undefined, isKids: false, maturityLevel: DEFAULT_ADULT };

/** Add or edit a profile: name, avatar, kids mode, maturity rating, PIN lock; delete (with confirmation). */
export function ProfileEditorDialog({ target, onOpenChange, canDelete, restricted = false }: ProfileEditorDialogProps) {
  const create = useCreateProfile();
  const update = useUpdateProfile();
  const remove = useDeleteProfile();
  const { success } = useToast();
  const [draft, setDraft] = useState<Draft>(() => draftFor(target));
  const [nameError, setNameError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const avatarLabelId = useId();
  // `shown` stays on screen while the dialog animates out (else it flips to "Add a profile"); `openFor` is
  // null while closed, so reopening even the same target starts from a fresh draft.
  const [shown, setShown] = useState(target);
  const [openFor, setOpenFor] = useState(target);
  if (target !== openFor) {
    setOpenFor(target);
    if (target !== null) {
      // Reset during render, not in an effect: the first frame of an opened dialog shows its own draft.
      setShown(target);
      setDraft(draftFor(target));
      setNameError(null);
    }
  }

  useEffect(() => {
    if (!target) return;
    create.reset();
    update.reset();
    remove.reset();
    // Only when another profile (or "add") is opened: the mutation objects change on every render.
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  const profiles = useProfiles();
  const snapshot = shown?.mode === 'edit' ? shown.profile : null;
  // The cached list is the live copy once loaded (e.g. `hasPin` right after the lock below was changed); the
  // snapshot covers the moment the list does not have it (not loaded yet, or just deleted while closing).
  const editing = snapshot ? (profiles.data?.find((p) => p.id === snapshot.id) ?? snapshot) : null;
  const saving = create.isPending || update.isPending;
  const failure = create.error ?? update.error;

  const setKids = (isKids: boolean) =>
    setDraft((d) => ({
      ...d,
      isKids,
      maturityLevel: isKids
        ? d.maturityLevel > KIDS_MAX
          ? KIDS_DEFAULT_MATURITY
          : d.maturityLevel
        : d.maturityLevel,
    }));

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) return setNameError('Give the profile a name.');
    if (name.length > PROFILE_NAME_MAX_LENGTH)
      return setNameError(`Use at most ${PROFILE_NAME_MAX_LENGTH} characters.`);
    setNameError(null);
    const input = {
      name,
      isKids: draft.isKids,
      maturityLevel: draft.maturityLevel,
      ...(draft.avatar ? { avatar: draft.avatar } : {}),
    };
    if (editing) {
      update.mutate(
        { id: editing.id, input },
        {
          onSuccess: (profile) => {
            success('Profile saved', `${profile.name} is up to date.`);
            onOpenChange(false);
          },
        },
      );
    } else {
      create.mutate(input, {
        onSuccess: (profile) => {
          success('Profile added', `${profile.name} is ready to watch.`);
          onOpenChange(false);
        },
      });
    }
  };

  const onDelete = () => {
    if (!editing) return;
    remove.mutate(editing.id, {
      onSuccess: () => {
        success('Profile deleted', `${editing.name} and its viewing activity were removed.`);
        setConfirmDelete(false);
        onOpenChange(false);
      },
    });
  };

  const failureMessage = failure
    ? describeError(failure, {
        conflict: 'Another profile already uses that name.',
        profile_limit_reached: 'Your account can’t have more profiles. Ask the server owner if you need more.',
        forbidden: 'This change is not available on a restricted profile. Switch to another profile first.',
      }).message
    : null;

  return (
    <>
      <Dialog open={target !== null} onOpenChange={onOpenChange}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit profile' : 'Add a profile'}</DialogTitle>
            <DialogDescription>
              {editing
                ? restricted
                  ? 'Change how this profile looks. Its rating can only go down from here: anything else is changed from an 18+ profile.'
                  : 'Change how this profile looks and what it can watch.'
                : 'Add a profile for another person watching on this account.'}
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={onSubmit}
            className="grid gap-5"
            aria-label={editing ? 'Edit profile' : 'Add a profile'}
          >
            {failureMessage && <Alert variant="danger">{failureMessage}</Alert>}
            <div className="flex items-end gap-4">
              <Avatar
                src={avatarUrlFor(draft.avatar, editing)}
                name={draft.name || 'New profile'}
                size="lg"
                decorative
                className="hidden sm:inline-flex"
              />
              <FormField label="Name" error={nameError} className="flex-1">
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  maxLength={PROFILE_NAME_MAX_LENGTH}
                  autoComplete="off"
                  autoFocus={!editing}
                />
              </FormField>
            </div>
            <div className="grid gap-2">
              <p id={avatarLabelId} className="text-sm font-medium text-fg">
                Avatar
              </p>
              <AvatarPicker
                value={draft.avatar}
                onChange={(avatar) => setDraft((d) => ({ ...d, avatar }))}
                kidsFirst={draft.isKids}
                aria-labelledby={avatarLabelId}
              />
            </div>
            <Switch
              checked={draft.isKids}
              onCheckedChange={setKids}
              // A restricted profile may become a kids profile, never stop being one.
              disabled={restricted && !!editing?.isKids}
              label="Kids profile"
              description="A simpler home with titles rated for children (7+ and under) only."
            />
            <FormField
              label="Maturity rating"
              description="This profile only sees titles rated at or below this level."
            >
              <Select
                value={String(draft.maturityLevel)}
                onValueChange={(v) => setDraft((d) => ({ ...d, maturityLevel: Number(v) as MaturityLevel }))}
                options={maturityOptions(draft.isKids, restricted && editing ? editing.maturityLevel : DEFAULT_ADULT)}
              />
            </FormField>
            {editing && !editing.isKids && !restricted && <PinSection key={editing.id} profile={editing} />}
            <DialogFooter className="items-center sm:justify-between">
              {editing && canDelete && !restricted ? (
                <Button
                  variant="ghost"
                  className="text-danger hover:bg-danger/10"
                  leftIcon={<Trash aria-hidden="true" />}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete profile
                </Button>
              ) : (
                <span />
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <Button variant="ghost" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving}>
                  {editing ? 'Save' : 'Add profile'}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${editing?.name ?? 'this profile'}?`}
        description="Its My List, ratings and viewing history are deleted for good. Anything playing on it stops."
        confirmLabel="Delete profile"
        variant="danger"
        loading={remove.isPending}
        onConfirm={onDelete}
      >
        {remove.error && (
          <Alert variant="danger">
            {
              describeError(remove.error, {
                conflict: 'An account needs at least one profile, so this one cannot be deleted.',
              }).message
            }
          </Alert>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Preview URL for the chosen avatar key (same path scheme as the API's `avatarUrl`). */
function avatarUrlFor(avatar: string | undefined, editing: Profile | null): string | null {
  if (!avatar) return null;
  if (editing && editing.avatar === avatar) return editing.avatarUrl;
  return `/api/v1/profiles/avatars/${encodeURIComponent(avatar)}.svg`;
}

/** Set, change or remove the 4-digit profile lock (the account password confirms the change). */
function PinSection({ profile }: { profile: Profile }) {
  const setPin = useSetProfilePin();
  const { success } = useToast();
  const [open, setOpen] = useState(false);
  const [pin, setPinValue] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setOpen(false);
    setPinValue('');
    setPassword('');
    setError(null);
    setPin.reset();
  };

  const submit = (nextPin: string | null) => {
    if (nextPin !== null && !/^\d{4}$/.test(nextPin)) return setError('The PIN must be exactly 4 digits.');
    if (!password) return setError('Enter your account password to confirm.');
    setError(null);
    setPin.mutate(
      { id: profile.id, pin: nextPin, password },
      {
        onSuccess: () => {
          success(nextPin ? 'Profile lock saved' : 'Profile lock removed');
          reset();
        },
        onError: (err) =>
          setError(
            isApiError(err, 'invalid_credentials')
              ? 'That account password is not correct.'
              : describeError(err).message,
          ),
      },
    );
  };

  // The section sits inside the profile form: Enter in its fields saves the PIN, not the profile.
  const onFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submit(pin);
  };

  return (
    <section
      className="grid gap-3 rounded-lg border border-border bg-white/[0.02] p-4"
      aria-label="Profile lock"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {profile.hasPin ? (
            <Lock className="size-4 text-primary" aria-hidden="true" />
          ) : (
            <LockOpen className="size-4 text-muted" aria-hidden="true" />
          )}
          <div>
            <p className="text-sm font-medium text-fg">Profile lock</p>
            <p className="text-xs text-muted">
              {profile.hasPin
                ? 'A 4-digit PIN is needed to open this profile.'
                : 'Anyone on this account can open this profile.'}
            </p>
          </div>
        </div>
        {!open && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            {profile.hasPin ? 'Change' : 'Add PIN'}
          </Button>
        )}
      </div>
      {open && (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="New 4-digit PIN">
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={pin}
              onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
              onKeyDown={onFieldKeyDown}
            />
          </FormField>
          <FormField label="Account password">
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={onFieldKeyDown}
            />
          </FormField>
          {error && (
            <p role="alert" className="text-xs font-medium text-danger sm:col-span-2">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button
              size="sm"
              onClick={() => submit(pin)}
              loading={setPin.isPending && setPin.variables?.pin !== null}
            >
              Save PIN
            </Button>
            {profile.hasPin && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => submit(null)}
                loading={setPin.isPending && setPin.variables?.pin === null}
              >
                Remove lock
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
