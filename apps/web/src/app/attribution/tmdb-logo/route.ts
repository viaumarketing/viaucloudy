import { connection } from 'next/server';
import { resolveTmdbLogo } from '@/lib/tmdb-logo';

/**
 * The official TMDB logo for the attribution (footer, About): a redirect to `TMDB_LOGO_URL`, read when the request
 * comes in (not at build time), else to the build-time `NEXT_PUBLIC_TMDB_LOGO_URL`; 404 while neither is set, and
 * the page keeps its labelled placeholder. Browsers may keep the answer for five minutes.
 */
export async function GET(): Promise<Response> {
  await connection();
  const target = resolveTmdbLogo({
    TMDB_LOGO_URL: process.env.TMDB_LOGO_URL,
    NEXT_PUBLIC_TMDB_LOGO_URL: process.env.NEXT_PUBLIC_TMDB_LOGO_URL,
  });
  const cacheControl = 'public, max-age=300';
  if (!target) return new Response(null, { status: 404, headers: { 'cache-control': cacheControl } });
  return new Response(null, { status: 307, headers: { location: target, 'cache-control': cacheControl } });
}
