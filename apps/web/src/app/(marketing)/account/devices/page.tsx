import type { Metadata } from 'next';
import { DevicesView } from '@/components/account/devices-view';

export const metadata: Metadata = { title: 'Devices', robots: { index: false } };

export default function AccountDevicesPage() {
  return <DevicesView />;
}
