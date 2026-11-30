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
  });
});
