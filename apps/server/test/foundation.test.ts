import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { maturityFromRating } from '@viaucloudy/contracts';
import { createTestContext, type TestContext } from './helpers';

describe('foundation', () => {
  let t: TestContext;
  beforeAll(async () => {
    t = await createTestContext();
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it('renders unknown routes as the standard error shape', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('serves OpenAPI docs', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/docs/json' });
    expect(res.statusCode).toBe(200);
    expect(res.json().openapi).toMatch(/^3\./);
  });

  it('creates users with entitlements from their plan', async () => {
    const { user } = await t.createUser({ plan: { slug: 'premium', name: 'Premium', maxStreams: 4, maxQuality: '2160p' } });
    const ent = await t.app.services.entitlements.getForUser(user.id);
    expect(ent).toMatchObject({ active: true, maxStreams: 4, maxQuality: '2160p', planName: 'Premium' });
    const { user: noPlan } = await t.createUser({ plan: null });
    expect((await t.app.services.entitlements.getForUser(noPlan.id)).active).toBe(false);
    const { user: owner } = await t.createUser({ plan: null, role: 'owner' });
    expect((await t.app.services.entitlements.getForUser(owner.id)).active).toBe(true);
  });

  it('round-trips settings with defaults and validation', async () => {
    expect(await t.app.services.settings.get('server.name')).toBe('ViauCloudy');
    await t.app.services.settings.set('server.name', 'Family Cinema');
    expect(await t.app.services.settings.get('server.name')).toBe('Family Cinema');
    await expect(t.app.services.settings.set('transcoding.maxConcurrent', 0)).rejects.toThrow();
  });

  it('maps certifications to maturity levels', () => {
    expect(maturityFromRating('PG-13')).toBe(13);
    expect(maturityFromRating('TV-Y7')).toBe(7);
    expect(maturityFromRating('FSK 16')).toBe(16);
    expect(maturityFromRating(null)).toBe(18);
  });
});
