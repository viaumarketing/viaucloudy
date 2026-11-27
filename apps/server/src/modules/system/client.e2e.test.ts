import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../app';
import { createTestContext, type TestContext } from '../../../test/helpers';
// The typed client ships TypeScript source; import just the pieces this module owns.
import { ApiError, HttpClient } from '../../../../../packages/api-client/src/http';
import { SystemApi } from '../../../../../packages/api-client/src/system';

/** A `fetch` that routes into `app.inject`. */
function injectFetch(app: App): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const res = await app.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      payload: init?.body as string | undefined,
    });
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    return new Response(res.statusCode === 204 ? null : res.rawPayload, { status: res.statusCode, headers });
  };
}

describe('api-client SystemApi ↔ server', () => {
  let t: TestContext;
  let api: SystemApi;
  let http: HttpClient;
  beforeAll(async () => {
    t = await createTestContext();
    http = new HttpClient({ baseUrl: 'http://nas.local', identity: { platform: 'web', deviceName: 'Browser' }, fetch: injectFetch(t.app) });
    api = new SystemApi(http);
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('health() reports ok, and the degraded HealthStatus instead of throwing on the 503', async () => {
    expect(await api.health()).toMatchObject({ status: 'ok', database: 'ok' });

    const original = t.app.db.execute;
    (t.app.db as { execute: unknown }).execute = async () => {
      throw new Error('connection refused');
    };
    try {
      expect(await api.health()).toMatchObject({ status: 'degraded', database: 'error', version: expect.any(String) });
    } finally {
      (t.app.db as { execute: unknown }).execute = original;
    }
  });

  it('legal() returns the operator texts', async () => {
    expect(await api.legal()).toEqual({ operatorName: null, contactEmail: null, terms: { markdown: null, url: null }, privacy: { markdown: null, url: null } });
    await t.app.services.settings.setMany({ 'legal.termsUrl': 'https://nas.example/terms', 'legal.privacyMarkdown': '# Privacy' });
    expect(await api.legal()).toMatchObject({ terms: { url: 'https://nas.example/terms', markdown: null }, privacy: { markdown: '# Privacy', url: null } });
  });

  it('info() and error bodies on ApiError', async () => {
    expect(await api.info()).toMatchObject({ name: 'ViauCloudy', setupRequired: true });
    const err = await http.request('GET', '/auth/me').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized', body: { error: { code: 'unauthorized' } } });
  });
});
