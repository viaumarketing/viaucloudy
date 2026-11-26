import type { Metadata } from 'next';
import { ProfilesScreen } from '@/components/profiles/profiles-screen';
import { firstParam, safeNext, type PageSearchParams } from '@/lib/routes';

export const metadata: Metadata = { title: 'Who’s watching?' };

export default async function ProfilesPage({ searchParams }: PageSearchParams) {
  const params = await searchParams;
  return (
    <ProfilesScreen
      next={safeNext(firstParam(params.next))}
      manage={firstParam(params.manage) === '1'}
      selectId={firstParam(params.select) ?? null}
    />
  );
}
