import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../../test/helpers';

/** Mirrors packages/api-client/src/billing.test.ts: every client call must hit a registered, documented route. */
const ROUTES = [
  ['GET', '/api/v1/plans'],
  ['GET', '/api/v1/billing/subscription'],
  ['POST', '/api/v1/billing/checkout'],
  ['POST', '/api/v1/billing/change-plan'],
  ['POST', '/api/v1/billing/cancel'],
  ['POST', '/api/v1/billing/resume'],
  ['POST', '/api/v1/billing/portal'],
  ['GET', '/api/v1/billing/invoices'],
  ['POST', '/api/v1/billing/webhook'],
  ['GET', '/api/v1/admin/plans'],
  ['POST', '/api/v1/admin/plans'],
  ['PATCH', '/api/v1/admin/plans/:id'],
  ['DELETE', '/api/v1/admin/plans/:id'],
  ['POST', '/api/v1/admin/users/:id/subscription'],
  ['DELETE', '/api/v1/admin/users/:id/subscription'],
] as const;

describe('billing: routes', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());

  it('registers every route the API client calls', () => {
    for (const [method, url] of ROUTES) expect(t.app.hasRoute({ method, url }), `${method} ${url}`).toBe(true);
  });

  it('documents them in the OpenAPI spec', async () => {
    const spec = (await t.app.inject({ method: 'GET', url: '/api/docs/json' })).json();
    for (const [method, url] of ROUTES) {
      const path = url.replace(/:(\w+)/g, '{$1}');
      expect(spec.paths[path]?.[method.toLowerCase()], `${method} ${path}`).toBeDefined();
    }
    expect(spec.paths['/api/v1/billing/checkout'].post.security).toEqual([{ bearerAuth: [] }]);
  });
});
