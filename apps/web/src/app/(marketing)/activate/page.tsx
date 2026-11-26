import type { Metadata } from 'next';
import { Guard } from '@/components/guards/guard';
import { PlaceholderPage } from '@/components/layout/placeholder-page';
import { firstParam, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = { title: 'Activate a TV' };

export default async function ActivatePage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const code = firstParam(params.code);
  return (
    <Guard require="account" embedded>
      <PlaceholderPage
        title="Activate a TV"
        description="Enter the code shown on your TV (or scan its QR code), check which device it is, then approve or deny the sign-in."
        apis={[
          'GET /auth/device-code/{userCode} → useDeviceCodeInfo()',
          'POST /auth/device-code/approve → useApproveDeviceCode()',
        ]}
      >
        {code && (
          <p className="text-sm text-subtle">
            Code from the link: <code className="font-mono text-muted">{code}</code>
          </p>
        )}
      </PlaceholderPage>
    </Guard>
  );
}
