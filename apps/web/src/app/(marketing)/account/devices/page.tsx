import type { Metadata } from 'next';
import { PlaceholderPage } from '@/components/layout/placeholder-page';

export const metadata: Metadata = { title: 'Devices' };

export default function Page() {
  return (
    <PlaceholderPage
      title={'Signed-in devices'}
      description={
        'Every browser, phone and TV signed in to this account, with “sign out” per device and “sign out of all devices”.'
      }
      apis={[
        'GET /devices → useDevices()',
        'DELETE /devices/{id} → useRevokeDevice()',
        'POST /devices/sign-out-all → useSignOutAllDevices()',
      ]}
    />
  );
}
