import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS_SECRET_MASK, type AdminSettings } from '@viaucloudy/contracts';
import { createTestContext, testConfig, type TestContext, type TestUser } from '../../../test/helpers';
import { auditLog, settings as settingsTable } from '../../db/schema';
import { SETTINGS } from '../../services/settings';
import { requester } from './test-support';

describe('admin settings', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let owner: TestUser;
  let admin: TestUser;

  beforeAll(async () => {
    t = await createTestContext();
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null });
    admin = await t.createUser({ role: 'admin', plan: null });
  });

  const get = async (token: string) => (await req('GET', '/admin/settings', token)).json<AdminSettings>();

  it('returns every setting with defaults, secrets masked ("" when unset)', async () => {
    const s = await get(admin.token);
    expect(Object.keys(s.values).sort()).toEqual(Object.keys(SETTINGS).sort());
    expect(s.values['server.name']).toBe('ViauCloudy');
    expect(s.values['transcoding.maxConcurrent']).toBe(3);
    expect(s.values['metadata.tmdbApiKey']).toBe('');
    expect(s.secretsSet).toEqual([]);
    expect(s.envOverridden).toEqual([]);
    const tmdb = s.fields.find((f) => f.key === 'metadata.tmdbApiKey')!;
    expect(tmdb).toMatchObject({ secret: true, public: false, envVar: 'TMDB_API_KEY', envOverridden: false, default: '' });
    expect(s.fields.find((f) => f.key === 'registration.open')).toMatchObject({ secret: false, public: true, envVar: null, default: true });

    await t.app.services.settings.set('metadata.tmdbApiKey', 'tmdb-secret-value');
    const after = await get(admin.token);
    expect(after.values['metadata.tmdbApiKey']).toBe(SETTINGS_SECRET_MASK);
    expect(after.secretsSet).toEqual(['metadata.tmdbApiKey']);
    expect(JSON.stringify(after)).not.toContain('tmdb-secret-value');
  });

  it('updates non-secret settings (admins allowed) and audits old → new values', async () => {
    const res = await req('PATCH', '/admin/settings', admin.token, {
      'server.name': 'Home Cinema',
      'transcoding.maxConcurrent': 5,
      'registration.open': false,
      'transcoding.hwAccel': 'vaapi',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<AdminSettings>().values).toMatchObject({ 'server.name': 'Home Cinema', 'transcoding.maxConcurrent': 5, 'registration.open': false });
    expect(await t.app.services.settings.get('transcoding.hwAccel')).toBe('vaapi');
    // Persisted (not only cached).
    const [row] = await t.db.select().from(settingsTable).where(eq(settingsTable.key, 'server.name'));
    expect(row!.value).toBe('Home Cinema');
    // The public system info reflects it.
    expect((await req('GET', '/system/info')).json().name).toBe('Home Cinema');

    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'admin.settings.update'));
    expect(entry!.actorUserId).toBe(admin.user.id);
    expect(JSON.parse(entry!.meta!).changes['server.name']).toEqual({ from: 'ViauCloudy', to: 'Home Cinema' });

    // Re-sending the current values is a no-op (no new audit entry).
    await req('PATCH', '/admin/settings', admin.token, { 'server.name': 'Home Cinema' });
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'admin.settings.update'))).toHaveLength(1);
  });

  it('rejects unknown keys and invalid values without saving anything', async () => {
    const unknown = await req('PATCH', '/admin/settings', owner.token, { 'server.name': 'X', 'server.colour': 'red', __proto__x: 1 });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.details.unknownKeys).toEqual(['server.colour', '__proto__x']);

    const invalid = await req('PATCH', '/admin/settings', owner.token, {
      'server.name': 'Valid name',
      'transcoding.maxConcurrent': 100,
      'transcoding.hwAccel': 'quantum',
      'registration.open': 'yes',
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('validation_failed');
    expect(invalid.json().error.details.invalid.map((i: { key: string }) => i.key)).toEqual([
      'transcoding.maxConcurrent',
      'transcoding.hwAccel',
      'registration.open',
    ]);
    expect(await t.app.services.settings.get('server.name')).toBe('ViauCloudy');

    expect((await req('PATCH', '/admin/settings', owner.token, ['server.name'])).statusCode).toBe(400);
  });

  it('normalizes input: trims strings, lowercase currency, uppercase country; rejects malformed codes', async () => {
    const res = await req('PATCH', '/admin/settings', admin.token, {
      'server.name': '  Home Cinema  ',
      'billing.currency': ' EUR ',
      'metadata.country': 'gb',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<AdminSettings>().values).toMatchObject({ 'server.name': 'Home Cinema', 'billing.currency': 'eur', 'metadata.country': 'GB' });
    expect((await req('GET', '/system/info')).json().billing.currency).toBe('eur');

    const bad = await req('PATCH', '/admin/settings', admin.token, {
      'server.name': '   ',
      'billing.currency': 'e1r',
      'metadata.country': '1x',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.invalid.map((i: { key: string }) => i.key)).toEqual(['server.name', 'billing.currency', 'metadata.country']);
    expect(await t.app.services.settings.get('billing.currency')).toBe('eur');
  });

  it('secrets: owner only, mask leaves unchanged, empty string clears, values never logged', async () => {
    // Admins cannot set or clear secrets (no oracle either: same answer whatever the value).
    for (const value of ['guess', '']) {
      const res = await req('PATCH', '/admin/settings', admin.token, { 'billing.stripeSecretKey': value });
      expect(res.statusCode).toBe(403);
    }
    // ... but a whole-form save that echoes the mask is fine.
    const echo = await req('PATCH', '/admin/settings', admin.token, { 'billing.stripeSecretKey': SETTINGS_SECRET_MASK, 'server.name': 'Form' });
    expect(echo.statusCode).toBe(200);

    const set = await req('PATCH', '/admin/settings', owner.token, { 'billing.stripeSecretKey': '  sk_test_123secret  ', 'metadata.tvdbApiKey': 'tvdb-key' });
    expect(set.statusCode).toBe(200);
    expect(set.json<AdminSettings>().values['billing.stripeSecretKey']).toBe(SETTINGS_SECRET_MASK);
    expect(set.json<AdminSettings>().secretsSet.sort()).toEqual(['billing.stripeSecretKey', 'metadata.tvdbApiKey']);
    expect(await t.app.services.settings.get('billing.stripeSecretKey')).toBe('sk_test_123secret');

    // Mask → unchanged.
    await req('PATCH', '/admin/settings', owner.token, { 'billing.stripeSecretKey': SETTINGS_SECRET_MASK });
    expect(await t.app.services.settings.get('billing.stripeSecretKey')).toBe('sk_test_123secret');

    // '' → cleared.
    const cleared = await req('PATCH', '/admin/settings', owner.token, { 'billing.stripeSecretKey': '' });
    expect(cleared.json<AdminSettings>().values['billing.stripeSecretKey']).toBe('');
    expect(cleared.json<AdminSettings>().secretsSet).toEqual(['metadata.tvdbApiKey']);
    expect(await t.app.services.settings.get('billing.stripeSecretKey')).toBe('');

    // A whitespace-only value clears too (it is never a real key).
    const blank = await req('PATCH', '/admin/settings', owner.token, { 'metadata.tvdbApiKey': '   ' });
    expect(blank.json<AdminSettings>().secretsSet).toEqual([]);
    expect(await t.db.select().from(settingsTable).where(eq(settingsTable.key, 'metadata.tvdbApiKey'))).toEqual([]);

    const entries = await t.db.select().from(auditLog).where(eq(auditLog.action, 'admin.settings.update'));
    const metas = entries.map((e) => JSON.parse(e.meta!));
    expect(metas.map((m) => m.secrets)).toContainEqual({ 'billing.stripeSecretKey': 'updated', 'metadata.tvdbApiKey': 'updated' });
    expect(metas.map((m) => m.secrets)).toContainEqual({ 'billing.stripeSecretKey': 'cleared' });
    const everything = JSON.stringify(entries);
    expect(everything).not.toContain('sk_test_123secret');
    expect(everything).not.toContain('tvdb-key');
  });
});

describe('admin settings with environment overrides', () => {
  let t: TestContext;
  let req: ReturnType<typeof requester>;
  let owner: TestUser;

  beforeAll(async () => {
    const base = testConfig();
    t = await createTestContext({
      config: { envOverrides: { ...base.envOverrides, TMDB_API_KEY: 'env-tmdb-key', HW_ACCEL: 'nvenc' } },
    });
    req = requester(t);
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await t.reset();
    owner = await t.createUser({ role: 'owner', plan: null });
  });

  it('reports env-overridden keys with their effective (masked) value', async () => {
    const s = (await req('GET', '/admin/settings', owner.token)).json<AdminSettings>();
    expect(s.envOverridden.sort()).toEqual(['metadata.tmdbApiKey', 'transcoding.hwAccel']);
    expect(s.values['metadata.tmdbApiKey']).toBe(SETTINGS_SECRET_MASK);
    expect(s.secretsSet).toEqual(['metadata.tmdbApiKey']);
    expect(s.values['transcoding.hwAccel']).toBe('nvenc');
    expect(s.fields.find((f) => f.key === 'transcoding.hwAccel')).toMatchObject({ envOverridden: true, envVar: 'HW_ACCEL' });
    expect(JSON.stringify(s)).not.toContain('env-tmdb-key');
  });

  it('refuses to change env-overridden keys with 409 (echoing the shown value is fine)', async () => {
    for (const body of [{ 'metadata.tmdbApiKey': 'other' }, { 'metadata.tmdbApiKey': '' }, { 'transcoding.hwAccel': 'vaapi' }]) {
      const res = await req('PATCH', '/admin/settings', owner.token, body);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('conflict');
      expect(res.json().error.details.envOverridden).toEqual(Object.keys(body));
    }
    const echo = await req('PATCH', '/admin/settings', owner.token, {
      'metadata.tmdbApiKey': SETTINGS_SECRET_MASK,
      'transcoding.hwAccel': 'nvenc',
      'server.name': 'Env box',
    });
    expect(echo.statusCode).toBe(200);
    expect(await t.app.services.settings.get('metadata.tmdbApiKey')).toBe('env-tmdb-key');
    expect(await t.app.services.settings.get('server.name')).toBe('Env box');
  });
});
