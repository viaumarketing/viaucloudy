import type { Metadata } from 'next';
import { NoAccessView } from '@/components/access/no-access-view';
import { Guard } from '@/components/guards/guard';
import { firstParam, isNotice, safeNext, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = { title: 'Waiting for access', robots: { index: false } };

/** Signed in without access: the guards send watch routes here (`?notice=access_required&next=…`). */
export default async function NoAccessPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  const notice = firstParam(params.notice);
  return (
    <Guard require="account">
      <NoAccessView notice={isNotice(notice) ? notice : null} next={safeNext(firstParam(params.next))} />
    </Guard>
  );
}
