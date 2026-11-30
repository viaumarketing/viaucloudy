'use client';

import {
  formatDate,
  formatPlatform,
  formatRelativeTime,
  useDevices,
  useRevokeDevice,
  useSession,
  useSignOutAllDevices,
} from '@viaucloudy/app-core';
import type { Device } from '@viaucloudy/contracts';
import { MonitorSmartphone, Tv } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useSignOutAction } from '@/components/layout/use-sign-out';
import { Alert, Badge, Button, ConfirmDialog, EmptyState, ErrorState, Skeleton, useToast } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { routes } from '@/lib/routes';
import { PlatformIcon } from './platform-icon';

/** "Signed in Mar 4, 2026 · Last used 3 minutes ago" for one device. */
export function deviceActivity(device: Pick<Device, 'current' | 'lastSeenAt' | 'createdAt'>, now = Date.now()): string {
  const seen = device.current ? 'Active now' : `Last used ${formatRelativeTime(device.lastSeenAt, { now })}`;
  return `${seen} · Signed in ${formatDate(device.createdAt)}`;
}

const REVOKE_ERRORS = { not_found: 'That device was already signed out.' };

/** Every device signed in to the account, with sign-out per device and for all others. */
export function DevicesView() {
  const session = useSession();
  const devices = useDevices();
  const revoke = useRevokeDevice();
  const signOutAll = useSignOutAllDevices();
  const signOutHere = useSignOutAction();
  const { success, error: toastError } = useToast();
  const [revoking, setRevoking] = useState<Device | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const kids = session.isKidsProfile;
  const list = devices.data ?? [];
  const others = list.filter((d) => !d.current);

  const confirmRevoke = () => {
    const device = revoking;
    if (!device) return;
    revoke.mutate(device.id, {
      onSuccess: () => {
        setRevoking(null);
        success(`${device.name} is signed out`, 'It will need to sign in again to watch.');
      },
      onError: (error) => {
        setRevoking(null);
        toastError('That device wasn’t signed out', describeError(error, REVOKE_ERRORS).message);
        void devices.refetch();
      },
    });
  };

  const confirmSignOutAll = () =>
    signOutAll.mutate(undefined, {
      onSuccess: () => {
        setConfirmAll(false);
        success('Signed out everywhere else', 'Only this device is still signed in.');
      },
      onError: (error) => toastError('That didn’t work', describeError(error).message),
    });

  return (
    <section aria-labelledby="devices-title" className="grid gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="devices-title" className="font-display text-2xl font-extrabold tracking-tight text-fg">
            Signed-in devices
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            Every TV, phone, tablet and browser signed in to your account. Sign out the ones you don’t
            recognise or no longer use.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="secondary" size="sm">
            <Link href={routes.activate}>
              <Tv aria-hidden="true" />
              Sign in a TV
            </Link>
          </Button>
          {!kids && others.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setConfirmAll(true)}>
              Sign out all other devices
            </Button>
          )}
        </div>
      </div>

      {kids && (
        <Alert variant="info" title="Device sign-outs need a grown-up">
          You can see which devices are signed in. Switch to a grown-up’s profile to sign devices out.
        </Alert>
      )}

      {devices.isPending ? (
        <ul className="grid gap-3" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <li key={i}>
              <Skeleton className="h-[5.5rem] rounded-2xl" />
            </li>
          ))}
        </ul>
      ) : devices.isError ? (
        <ErrorState
          error={devices.error}
          title="We couldn’t load your devices"
          onRetry={() => void devices.refetch()}
          retrying={devices.isFetching}
        />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<MonitorSmartphone aria-hidden="true" />}
          title="No devices"
          description="Devices appear here once they sign in."
        />
      ) : (
        <>
          <ul className="grid gap-3">
            {list.map((device) => (
              <li
                key={device.id}
                className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface/80 p-4 backdrop-blur-xl sm:p-5"
              >
                <PlatformIcon platform={device.platform} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-semibold text-fg">{device.name}</p>
                    {device.current && (
                      <Badge variant="success" size="sm">
                        This device
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted">
                    {formatPlatform(device.platform)}
                    {device.appVersion ? ` · App ${device.appVersion}` : ''}
                    {device.lastIp ? ` · ${device.lastIp}` : ''}
                  </p>
                  <p className="text-xs text-subtle">{deviceActivity(device)}</p>
                </div>
                {device.current ? (
                  <Button variant="ghost" size="sm" onClick={signOutHere}>
                    Sign out
                  </Button>
                ) : (
                  !kids && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRevoking(device)}
                      aria-label={`Sign out ${device.name}`}
                    >
                      Sign out
                    </Button>
                  )
                )}
              </li>
            ))}
          </ul>
          {others.length === 0 && (
            <p className="text-sm text-muted">This is the only device signed in to your account.</p>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={revoking ? `Sign out ${revoking.name}?` : 'Sign out device?'}
        description="It is signed out right away and anything playing on it stops. It can sign in again with your password (or a TV code)."
        confirmLabel="Sign out device"
        variant="danger"
        loading={revoke.isPending}
        onConfirm={confirmRevoke}
      />
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Sign out of all other devices?"
        description={`${others.length} ${others.length === 1 ? 'device is' : 'devices are'} signed out right away. This browser stays signed in.`}
        confirmLabel="Sign out other devices"
        variant="danger"
        loading={signOutAll.isPending}
        onConfirm={confirmSignOutAll}
      />
    </section>
  );
}
