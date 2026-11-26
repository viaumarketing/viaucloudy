import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { HealthStatus, SystemInfo } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from '../../../test/helpers';

describe('system module', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('GET /health reports ok with a database check', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json<HealthStatus>();
    expect(body).toMatchObject({ status: 'ok', database: 'ok', version: expect.any(String) });
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('GET /health answers 503 when the database is unreachable', async () => {
    const original = t.app.db.execute;
    (t.app.db as { execute: unknown }).execute = async () => {
      throw new Error('connection refused');
    };
    try {
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ status: 'degraded', database: 'error' });
    } finally {
      (t.app.db as { execute: unknown }).execute = original;
    }
  });

  it('GET /system/info reports setup required until the first account exists', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/system/info' });
    expect(res.statusCode).toBe(200);
    expect(res.json<SystemInfo>()).toEqual({
      name: 'ViauCloudy',
      version: expect.any(String),
      setupRequired: true,
      registrationOpen: true,
      billing: { enabled: false, publishableKey: null, currency: 'usd' },
      metadata: { tmdb: false, tvdb: false },
      publicUrl: 'http://localhost:8080',
      activationUrl: 'http://localhost:8080/activate',
    });

    // Closed registration still lets the very first account in.
    await t.app.services.settings.set('registration.open', false);
    expect((await t.app.inject({ method: 'GET', url: '/api/v1/system/info' })).json<SystemInfo>().registrationOpen).toBe(true);

    await t.createUser({ role: 'owner' });
    const after = (await t.app.inject({ method: 'GET', url: '/api/v1/system/info' })).json<SystemInfo>();
    expect(after).toMatchObject({ setupRequired: false, registrationOpen: false });
  });

  it('exposes public settings but never secrets', async () => {
    await t.app.services.settings.setMany({
      'server.name': 'Family Cinema',
      'billing.stripeSecretKey': 'sk_test_supersecret',
      'billing.stripePublishableKey': 'pk_test_123',
      'billing.currency': 'eur',
    });
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/system/info' });
    const info = res.json<SystemInfo>();
    expect(info.name).toBe('Family Cinema');
    expect(info.billing).toEqual({ enabled: true, publishableKey: 'pk_test_123', currency: 'eur' });
    expect(res.body).not.toContain('sk_test_supersecret');
  });

  it('reports metadata provider status from the metadata service', async () => {
    const original = t.app.services.metadata.status;
    t.app.services.metadata.status = async () => ({ tmdb: true, tvdb: false });
    try {
      const info = (await t.app.inject({ method: 'GET', url: '/api/v1/system/info' })).json<SystemInfo>();
      expect(info.metadata).toEqual({ tmdb: true, tvdb: false });
    } finally {
      t.app.services.metadata.status = original;
    }
  });
});
