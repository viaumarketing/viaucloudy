import { describe, expect, it } from 'vitest';
import { createApiClient } from './index';

/** Records every request the client makes and answers with `respond(url)`. */
function recordingClient(respond: (url: URL) => unknown = () => ({})) {
  const calls: Array<{ method: string; path: string; query: Record<string, string>; body: unknown; auth: string | null }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.authorization ?? null,
    });
    return new Response(JSON.stringify(respond(url)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const api = createApiClient({ baseUrl: 'https://watch.example.com', identity: { platform: 'web', deviceName: 'Test' }, fetch: fetchImpl });
  return { api, calls };
}

const PLAN = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

const INVITE = '33333333-3333-4333-8333-333333333333';
const CODE = 'AbCdEfGhIjKlMnOpQrStUv';

describe('AccessApi', () => {
  it('maps every method to its route', async () => {
    const { api, calls } = recordingClient();
    await api.http.storeTokens({ accessToken: 'tok' });

    await api.access.invite(CODE);
    await api.access.redeemInvite(CODE);
    await api.access.adminListPlans();
    await api.access.adminCreatePlan({ slug: 'gold', name: 'Gold' });
    await api.access.adminUpdatePlan(PLAN, { isActive: false });
    await api.access.adminDeletePlan(PLAN);
    await api.access.adminGrantSubscription(USER, { planId: PLAN, note: 'gift' });
    await api.access.adminRevokeSubscription(USER);
    await api.access.adminListInvites();
    await api.access.adminCreateInvite({ planId: PLAN, note: 'Mom' });
    await api.access.adminRevokeInvite(INVITE);

    expect(calls.map((c) => [c.method, c.path, c.query, c.body])).toEqual([
      ['GET', `/api/v1/invites/${CODE}`, {}, undefined],
      ['POST', '/api/v1/invites/redeem', {}, { code: CODE }],
      ['GET', '/api/v1/admin/plans', {}, undefined],
      ['POST', '/api/v1/admin/plans', {}, { slug: 'gold', name: 'Gold' }],
      ['PATCH', `/api/v1/admin/plans/${PLAN}`, {}, { isActive: false }],
      ['DELETE', `/api/v1/admin/plans/${PLAN}`, {}, undefined],
      ['POST', `/api/v1/admin/users/${USER}/subscription`, {}, { planId: PLAN, note: 'gift' }],
      ['DELETE', `/api/v1/admin/users/${USER}/subscription`, {}, undefined],
      ['GET', '/api/v1/admin/invites', {}, undefined],
      ['POST', '/api/v1/admin/invites', {}, { planId: PLAN, note: 'Mom' }],
      ['DELETE', `/api/v1/admin/invites/${INVITE}`, {}, undefined],
    ]);
    // The invite preview is public: no bearer token is sent; everything else is authenticated.
    expect(calls[0]!.auth).toBeNull();
    expect(calls.slice(1).every((c) => c.auth === 'Bearer tok')).toBe(true);
  });
});
