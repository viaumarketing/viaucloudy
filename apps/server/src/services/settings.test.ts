import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { createTestContext, type TestContext } from '../../test/helpers';
import { auditLog, settings as settingsTable } from '../db/schema';
import { SettingsService } from './settings';

describe('SettingsService.setMany', () => {
  let t: TestContext;
  let settings: SettingsService;

  beforeAll(async () => {
    t = await createTestContext();
    settings = t.app.services.settings;
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const storedKeys = async () => (await t.db.select({ key: settingsTable.key }).from(settingsTable)).map((r) => r.key).sort();

  /** Makes deleting `key` from the settings table fail, i.e. a database error after the upsert ran. */
  async function failDeletesOf(key: string): Promise<() => Promise<void>> {
    await t.db.execute(sql.raw(`
      create or replace function test_settings_refuse_delete() returns trigger language plpgsql as $$
      begin
        if old.key = '${key}' then raise exception 'simulated failure deleting %', old.key; end if;
        return old;
      end $$`));
    await t.db.execute(sql.raw('create trigger test_settings_refuse_delete before delete on settings for each row execute function test_settings_refuse_delete()'));
    return async () => {
      await t.db.execute(sql.raw('drop trigger if exists test_settings_refuse_delete on settings'));
      await t.db.execute(sql.raw('drop function if exists test_settings_refuse_delete()'));
    };
  }

  it('validates every value before writing any, reporting each invalid key', async () => {
    const err = await settings
      .setMany({ 'server.name': 'Valid', 'transcoding.maxConcurrent': 100, 'transcoding.preset': 'warp' as never })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ZodError);
    const paths = (err as ZodError).issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(['transcoding.maxConcurrent', 'transcoding.preset']));
    expect(paths).not.toContain('server.name');
    expect(await storedKeys()).toEqual([]);
    expect(await settings.get('server.name')).toBe('ViauCloudy');

    await expect(settings.setMany({ 'no.such.key': 1 } as never)).rejects.toBeInstanceOf(ZodError);
    await expect(settings.setMany({ 'server.name': 'X' }, { reset: ['server.name'] })).rejects.toBeInstanceOf(ZodError);
  });

  it('writes all values and resets keys together, then serves them from the cache', async () => {
    await settings.set('metadata.tmdbApiKey', 'tmdb-key');
    await settings.setMany({ 'server.name': 'Home Cinema', 'registration.open': false, 'transcoding.maxConcurrent': 5 }, { reset: ['metadata.tmdbApiKey'] });

    expect(await storedKeys()).toEqual(['registration.open', 'server.name', 'transcoding.maxConcurrent']);
    expect(await settings.getMany(['server.name', 'registration.open', 'transcoding.maxConcurrent', 'metadata.tmdbApiKey'] as const)).toEqual({
      'server.name': 'Home Cinema',
      'registration.open': false,
      'transcoding.maxConcurrent': 5,
      'metadata.tmdbApiKey': '',
    });
    // A fresh service reading the table agrees with the cache.
    const fresh = new SettingsService(t.db, t.config);
    expect(await fresh.get('transcoding.maxConcurrent')).toBe(5);

    // Overwrites existing rows.
    await settings.setMany({ 'transcoding.maxConcurrent': 7 });
    const [row] = await t.db.select().from(settingsTable).where(eq(settingsTable.key, 'transcoding.maxConcurrent'));
    expect(row!.value).toBe(7);
  });

  it('treats undefined values as "leave unchanged" (optional fields), not as invalid', async () => {
    await settings.set('server.name', 'Before');
    await settings.setMany({ 'server.name': undefined, 'registration.open': false });
    expect(await settings.get('server.name')).toBe('Before');
    expect(await settings.get('registration.open')).toBe(false);
    expect(await storedKeys()).toEqual(['registration.open', 'server.name']);
    // Only undefined values: nothing to write, not even a transaction.
    await settings.setMany({ 'transcoding.preset': undefined });
    expect(await storedKeys()).toEqual(['registration.open', 'server.name']);
  });

  it('saves nothing and keeps the cache when the database fails part-way', async () => {
    await settings.set('metadata.tmdbApiKey', 'tmdb-key');
    const restore = await failDeletesOf('metadata.tmdbApiKey');
    try {
      await expect(settings.setMany({ 'server.name': 'Half saved?' }, { reset: ['metadata.tmdbApiKey'] })).rejects.toThrow();
    } finally {
      await restore();
    }
    expect(await storedKeys()).toEqual(['metadata.tmdbApiKey']);
    expect(await settings.get('server.name')).toBe('ViauCloudy');
    expect(await settings.get('metadata.tmdbApiKey')).toBe('tmdb-key');
  });

  it('admin PATCH /admin/settings is all-or-nothing too', async () => {
    const owner = await t.createUser({ role: 'owner', plan: null });
    await settings.set('metadata.tmdbApiKey', 'tmdb-key');
    const patch = (body: object) =>
      t.app.inject({ method: 'PATCH', url: '/api/v1/admin/settings', headers: t.bearer(owner.token), payload: body });

    const restore = await failDeletesOf('metadata.tmdbApiKey');
    try {
      const res = await patch({ 'server.name': 'Half saved?', 'transcoding.maxConcurrent': 6, 'metadata.tmdbApiKey': '' });
      expect(res.statusCode).toBe(500);
    } finally {
      await restore();
    }
    expect(await storedKeys()).toEqual(['metadata.tmdbApiKey']);
    expect(await settings.get('server.name')).toBe('ViauCloudy');
    expect(await settings.get('transcoding.maxConcurrent')).toBe(3);
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, 'admin.settings.update'))).toHaveLength(0);

    // Without the failure the same request saves everything at once.
    const ok = await patch({ 'server.name': 'Saved', 'transcoding.maxConcurrent': 6, 'metadata.tmdbApiKey': '' });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await storedKeys()).toEqual(['server.name', 'transcoding.maxConcurrent']);
    expect(ok.json().values).toMatchObject({ 'server.name': 'Saved', 'transcoding.maxConcurrent': 6, 'metadata.tmdbApiKey': '' });
  });
});
