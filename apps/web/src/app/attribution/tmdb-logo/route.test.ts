import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

// `connection()` needs Next's request scope; the handler's own logic is what is tested here.
vi.mock('next/server', () => ({ connection: async () => undefined }));

afterEach(() => vi.unstubAllEnvs());

describe('GET /attribution/tmdb-logo', () => {
  it('redirects to TMDB_LOGO_URL, read at request time', async () => {
    vi.stubEnv('TMDB_LOGO_URL', 'https://cdn.example.com/tmdb-short.svg');
    const response = await GET();
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://cdn.example.com/tmdb-short.svg');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');

    vi.stubEnv('TMDB_LOGO_URL', '/attribution/tmdb.svg');
    expect((await GET()).headers.get('location')).toBe('/attribution/tmdb.svg');
  });

  it('answers 204 No Content without a (usable) logo, so the page keeps its placeholder (no console error)', async () => {
    vi.stubEnv('TMDB_LOGO_URL', '');
    vi.stubEnv('NEXT_PUBLIC_TMDB_LOGO_URL', '');
    const none = await GET();
    expect(none.status).toBe(204);
    expect(await none.text()).toBe('');
    expect(none.headers.get('cache-control')).toBe('public, max-age=300');
    vi.stubEnv('TMDB_LOGO_URL', 'javascript:alert(1)');
    const response = await GET();
    expect(response.status).toBe(204);
    expect(response.headers.get('location')).toBeNull();
  });

  it('falls back to the build-time NEXT_PUBLIC_TMDB_LOGO_URL', async () => {
    vi.stubEnv('TMDB_LOGO_URL', '');
    vi.stubEnv('NEXT_PUBLIC_TMDB_LOGO_URL', '/attribution/tmdb.svg');
    const response = await GET();
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/attribution/tmdb.svg');
  });
});
