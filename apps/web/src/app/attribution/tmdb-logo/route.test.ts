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

  it('answers 404 without a (usable) logo, so the page keeps its placeholder', async () => {
    vi.stubEnv('TMDB_LOGO_URL', '');
    vi.stubEnv('NEXT_PUBLIC_TMDB_LOGO_URL', '');
    expect((await GET()).status).toBe(404);
    vi.stubEnv('TMDB_LOGO_URL', 'javascript:alert(1)');
    const response = await GET();
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
  });
});
