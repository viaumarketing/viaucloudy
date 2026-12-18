'use client';

import { useLegalInfo } from '@vyntrix/app-core';
import { useBrandName } from '@/lib/brand';

/**
 * Who runs this server and how to reach them, from Admin › Settings › Legal. Without a name, texts say
 * "the server owner".
 */
export function useOwnerContact() {
  const legal = useLegalInfo();
  const brandName = useBrandName();
  const owner = legal.data?.operatorName?.trim() || null;
  const email = legal.data?.contactEmail?.trim() || null;
  return { owner, email, displayName: owner ?? 'the server owner', brandName };
}

/** "contact Example Media at help@example.com" (a mailto link when an address is published). */
export function ContactOwner({ subject }: { subject?: string }) {
  const { displayName, email } = useOwnerContact();
  if (!email) return <>contact {displayName}</>;
  const href = `mailto:${email}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
  return (
    <>
      contact {displayName} at{' '}
      <a href={href} className="font-medium [overflow-wrap:anywhere] text-fg underline underline-offset-2">
        {email}
      </a>
    </>
  );
}
