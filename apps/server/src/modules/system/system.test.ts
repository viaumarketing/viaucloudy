import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LegalInfo, type AdminSettings, type HealthStatus, type SystemInfo } from '@viaucloudy/contracts';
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

  describe('GET /system/legal', () => {
    const legal = async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/v1/system/legal' });
      expect(res.statusCode).toBe(200);
      return LegalInfo.parse(res.json());
    };

    it('is public and reports nothing until the operator provides texts', async () => {
      expect(await legal()).toEqual({
        operatorName: null,
        contactEmail: null,
        terms: { markdown: null, url: null },
        privacy: { markdown: null, url: null },
      });
    });

    it('returns what the admin saved in Admin → Settings (Markdown and / or links)', async () => {
      const owner = await t.createUser({ role: 'owner' });
      const terms = '# Terms of Use\n\nCumulus Cinema Ltd. offers **subscriptions** to its streaming service.';
      const res = await t.app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/settings',
        headers: t.bearer(owner.token),
        payload: {
          'legal.operatorName': '  Cumulus Cinema Ltd.  ',
          'legal.contactEmail': 'legal@cumulus.example',
          'legal.termsMarkdown': terms,
          'legal.privacyUrl': 'https://cumulus.example/privacy',
        },
      });
      expect(res.statusCode, res.body).toBe(200);
      const fields = res.json<AdminSettings>().fields.filter((f) => f.key.startsWith('legal.'));
      expect(fields.map((f) => f.key).sort()).toEqual([
        'legal.contactEmail',
        'legal.operatorName',
        'legal.privacyMarkdown',
        'legal.privacyUrl',
        'legal.termsMarkdown',
        'legal.termsUrl',
      ]);
      expect(fields.every((f) => f.public && !f.secret && f.default === '')).toBe(true);

      expect(await legal()).toEqual({
        operatorName: 'Cumulus Cinema Ltd.',
        contactEmail: 'legal@cumulus.example',
        terms: { markdown: terms, url: null },
        privacy: { markdown: null, url: 'https://cumulus.example/privacy' },
      });

      // Clearing a field (empty string) makes it null again.
      await t.app.inject({ method: 'PATCH', url: '/api/v1/admin/settings', headers: t.bearer(owner.token), payload: { 'legal.privacyUrl': '' } });
      expect((await legal()).privacy).toEqual({ markdown: null, url: null });
    });

    it('rejects links other than http(s), invalid e-mail addresses and oversized texts', async () => {
      const owner = await t.createUser({ role: 'owner' });
      for (const payload of [
        { 'legal.termsUrl': 'javascript:alert(1)' },
        { 'legal.privacyUrl': 'data:text/html,<script>alert(1)</script>' },
        { 'legal.termsUrl': 'not a url' },
        { 'legal.contactEmail': 'nobody' },
        { 'legal.termsMarkdown': 'x'.repeat(100_001) },
        { 'legal.operatorName': 42 },
      ]) {
        const res = await t.app.inject({ method: 'PATCH', url: '/api/v1/admin/settings', headers: t.bearer(owner.token), payload });
        expect(res.statusCode, JSON.stringify(payload).slice(0, 60)).toBe(400);
      }
      expect(await legal()).toMatchObject({ terms: { url: null, markdown: null }, contactEmail: null });
    });

    it('settings are admin-only to change', async () => {
      const viewer = await t.createUser();
      const res = await t.app.inject({ method: 'PATCH', url: '/api/v1/admin/settings', headers: t.bearer(viewer.token), payload: { 'legal.operatorName': 'Me' } });
      expect(res.statusCode).toBe(403);
      expect((await legal()).operatorName).toBeNull();
    });
  });
});
