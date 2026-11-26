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

describe('BillingApi', () => {
  it('maps every method to its route', async () => {
    const { api, calls } = recordingClient();
    await api.http.storeTokens({ accessToken: 'tok' });

    await api.billing.plans();
    await api.billing.subscription();
    await api.billing.checkout(PLAN);
    await api.billing.changePlan(PLAN);
    await api.billing.cancel();
    await api.billing.resume();
    await api.billing.portal();
    await api.billing.invoices();
    await api.billing.invoices({ limit: 5 });
    await api.billing.adminListPlans();
    await api.billing.adminCreatePlan({ slug: 'gold', name: 'Gold', priceCents: 999 });
    await api.billing.adminUpdatePlan(PLAN, { isActive: false });
    await api.billing.adminDeletePlan(PLAN);
    await api.billing.adminGrantSubscription(USER, { planId: PLAN, note: 'gift' });
    await api.billing.adminGrantSubscription(USER, { planId: PLAN }, { force: true });
    await api.billing.adminRevokeSubscription(USER);

    expect(calls.map((c) => [c.method, c.path, c.query, c.body])).toEqual([
      ['GET', '/api/v1/plans', {}, undefined],
      ['GET', '/api/v1/billing/subscription', {}, undefined],
      ['POST', '/api/v1/billing/checkout', {}, { planId: PLAN }],
      ['POST', '/api/v1/billing/change-plan', {}, { planId: PLAN }],
      ['POST', '/api/v1/billing/cancel', {}, {}],
      ['POST', '/api/v1/billing/resume', {}, {}],
      ['POST', '/api/v1/billing/portal', {}, {}],
      ['GET', '/api/v1/billing/invoices', {}, undefined],
      ['GET', '/api/v1/billing/invoices', { limit: '5' }, undefined],
      ['GET', '/api/v1/admin/plans', {}, undefined],
      ['POST', '/api/v1/admin/plans', {}, { slug: 'gold', name: 'Gold', priceCents: 999 }],
      ['PATCH', `/api/v1/admin/plans/${PLAN}`, {}, { isActive: false }],
      ['DELETE', `/api/v1/admin/plans/${PLAN}`, {}, undefined],
      ['POST', `/api/v1/admin/users/${USER}/subscription`, {}, { planId: PLAN, note: 'gift' }],
      ['POST', `/api/v1/admin/users/${USER}/subscription`, { force: 'true' }, { planId: PLAN }],
      ['DELETE', `/api/v1/admin/users/${USER}/subscription`, {}, undefined],
    ]);
    // The pricing page is public: no bearer token is sent; everything else is authenticated.
    expect(calls[0]!.auth).toBeNull();
    expect(calls.slice(1).every((c) => c.auth === 'Bearer tok')).toBe(true);
  });

  it('returns null when there is no subscription', async () => {
    const { api } = recordingClient(() => null);
    await expect(api.billing.subscription()).resolves.toBeNull();
  });
});
