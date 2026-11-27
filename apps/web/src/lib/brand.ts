'use client';

import { brand } from '@viaucloudy/design-tokens';
import { useLegalInfo, useSystemInfo } from '@viaucloudy/app-core';

/**
 * The brand shown before the server answers: `NEXT_PUBLIC_BRAND_NAME` when the image was built with one, else the
 * ViauCloudy brand. At runtime the server's name (admin setting `server.name`, `GET /system/info → name`) wins, so
 * a NAS owner can brand the published Docker image without rebuilding it.
 */
export const FALLBACK_BRAND_NAME: string = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || brand.name;

/** Picks the name to show: the server's (trimmed, non-empty) or the fallback. */
export function resolveBrandName(
  serverName: string | null | undefined,
  fallback = FALLBACK_BRAND_NAME,
): string {
  const name = typeof serverName === 'string' ? serverName.trim() : '';
  return name || fallback;
}

/** The service's display name: the server's name from system info, with the build-time value as fallback. */
export function useBrandName(): string {
  const system = useSystemInfo();
  return resolveBrandName(system.data?.name);
}

/** Who runs the service (legal pages, footer): `legal.operatorName`, else the brand name. */
export function useOperatorName(): string {
  const brandName = useBrandName();
  const legal = useLegalInfo();
  return resolveBrandName(legal.data?.operatorName, brandName);
}
