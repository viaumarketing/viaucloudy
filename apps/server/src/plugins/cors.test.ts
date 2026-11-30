import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../test/helpers';

/**
 * CORS for cross-origin clients: the Samsung Tizen / LG webOS apps load from file:// (`Origin: null`, some Tizen
 * firmware `file://`), the TV app's browser preview from its dev server. They write too (My List, ratings, profile
 * settings), so the preflight must allow PUT, PATCH and DELETE — not only @fastify/cors' default GET, HEAD, POST.
 */
describe('CORS for the TV web apps', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext({ config: { corsOrigins: ['null', 'file://', 'http://localhost:5207'] } });
  });
  afterAll(() => t.close());

  const preflight = (origin: string, method: string) =>
    t.app.inject({
      method: 'OPTIONS',
      url: '/api/v1/my-list/00000000-0000-4000-8000-000000000000',
      headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'authorization,content-type' },
    });

  it('allows every method the clients use for the configured origins (Origin: null included)', async () => {
    for (const origin of ['null', 'file://', 'http://localhost:5207']) {
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await preflight(origin, method);
        expect(res.statusCode, `${origin} ${method}`).toBe(204);
        expect(res.headers['access-control-allow-origin'], `${origin} ${method}`).toBe(origin);
        expect(String(res.headers['access-control-allow-methods']).split(',').map((m) => m.trim()), `${origin} ${method}`).toContain(method);
        expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('authorization');
      }
    }
  });

  it('answers other origins without CORS headers', async () => {
    const res = await preflight('https://evil.example', 'PUT');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    const get = await t.app.inject({ method: 'GET', url: '/api/v1/system/info', headers: { origin: 'https://evil.example' } });
    expect(get.statusCode).toBe(200);
    expect(get.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('a configured origin gets the CORS headers on the actual response', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/system/info', headers: { origin: 'null' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('null');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-expose-headers']).toBe('retry-after');
  });

  it('exposes Retry-After on a 429, so the TV apps can show how long to wait', async () => {
    // Sign-in allows 10 tries a minute per address (and 10 wrong passwords per account): the 11th answers 429.
    let res;
    for (let i = 0; i < 11; i++) {
      res = await t.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { origin: 'null' },
        payload: { email: 'nobody@example.com', password: 'wrong password', device: { name: 'TV', platform: 'tizen' } },
      });
    }
    expect(res!.statusCode).toBe(429);
    expect(res!.json().error.code).toBe('rate_limited');
    expect(Number(res!.headers['retry-after'])).toBeGreaterThan(0);
    expect(res!.headers['access-control-allow-origin']).toBe('null');
    const exposed = String(res!.headers['access-control-expose-headers']).split(',').map((h) => h.trim().toLowerCase());
    expect(exposed).toContain('retry-after');
  });
});
