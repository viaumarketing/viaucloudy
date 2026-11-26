import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { AdminSettings, AdminUpdateSettingsRequest, ErrorCodes, SETTINGS_SECRET_MASK, type AdminSettingField } from '@viaucloudy/contracts';
import { AppError, errors } from '../../lib/errors';
import { isPublicSetting, isSecretSetting, settingFromEnv, SETTINGS, type SettingKey } from '../../services/settings';
import { actorOf, ADMIN_TAGS, SECURED } from './shared';

const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

const isKnownKey = (key: string): key is SettingKey => Object.prototype.hasOwnProperty.call(SETTINGS, key);

/** Settings values are JSON primitives. */
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const isSet = (value: unknown): boolean => (typeof value === 'string' ? value.length > 0 : value !== null && value !== undefined);

/**
 * Stricter admin-side input rules on top of the registry schemas: canonical casing (the API contract promises
 * lowercase ISO currencies; certification countries are upper-case ISO-3166) and letters only.
 */
const NORMALIZE: Partial<Record<SettingKey, (value: string) => string>> = {
  'billing.currency': (v) => v.toLowerCase(),
  'metadata.country': (v) => v.toUpperCase(),
};
const FORMAT: Partial<Record<SettingKey, { pattern: RegExp; message: string }>> = {
  'billing.currency': { pattern: /^[a-z]{3}$/, message: 'Expected a 3-letter ISO-4217 currency code, e.g. "usd"' },
  'metadata.country': { pattern: /^[A-Z]{2}$/, message: 'Expected a 2-letter ISO-3166 country code, e.g. "US"' },
};

/** Trims strings (surrounding whitespace is always a copy & paste accident) and applies NORMALIZE. */
function normalizeInput(key: SettingKey, raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  return NORMALIZE[key]?.(trimmed) ?? trimmed;
}

/** Effective values (env overrides applied) with secrets masked. Secret values never leave this function. */
export async function settingsSnapshot(app: FastifyInstance): Promise<AdminSettings> {
  const settings = app.services.settings;
  const values: Record<string, unknown> = {};
  const envOverridden: string[] = [];
  const secretsSet: string[] = [];
  const fields: AdminSettingField[] = [];
  for (const key of SETTING_KEYS) {
    const value = await settings.get(key);
    const secret = isSecretSetting(key);
    const fromEnv = settings.isEnvOverridden(key);
    if (fromEnv) envOverridden.push(key);
    if (secret) {
      const present = isSet(value);
      if (present) secretsSet.push(key);
      values[key] = present ? SETTINGS_SECRET_MASK : '';
    } else {
      values[key] = value;
    }
    fields.push({
      key,
      secret,
      public: isPublicSetting(key),
      envVar: settingFromEnv(key) ?? null,
      envOverridden: fromEnv,
      default: secret ? '' : SETTINGS[key].default,
    });
  }
  return { values, envOverridden, secretsSet, fields };
}

interface SettingsPlan {
  set: Array<[SettingKey, unknown]>;
  clear: SettingKey[];
}

/**
 * Validates a PATCH body without saving anything. Errors are reported for every offending key at once, in
 * precedence order 400 (unknown keys, invalid values) → 403 (secrets need the owner) → 409 (env overridden).
 * Secrets are never compared with the submitted value for non-owners, so the API cannot be used as an oracle.
 */
async function planChanges(app: FastifyInstance, body: Record<string, unknown>, isOwner: boolean): Promise<SettingsPlan> {
  const settings = app.services.settings;
  const unknownKeys = Object.keys(body).filter((k) => !isKnownKey(k));
  if (unknownKeys.length) throw errors.badRequest('Unknown setting keys', { unknownKeys });

  const plan: SettingsPlan = { set: [], clear: [] };
  const invalid: Array<{ key: string; issues: unknown }> = [];
  const ownerOnly: string[] = [];
  const envLocked: string[] = [];

  for (const [rawKey, raw] of Object.entries(body)) {
    const key = rawKey as SettingKey;
    const secret = isSecretSetting(key);
    if (secret && raw === SETTINGS_SECRET_MASK) continue; // the masked value echoed back: unchanged
    if (secret && !isOwner) {
      ownerOnly.push(key);
      continue;
    }
    const candidate = normalizeInput(key, raw);
    if (settings.isEnvOverridden(key)) {
      // Re-submitting the displayed value of a non-secret env-backed key (a whole-form save) is not a change.
      if (!secret && sameValue(candidate, await settings.get(key))) continue;
      envLocked.push(key);
      continue;
    }
    if (secret && (candidate === '' || candidate === null)) {
      plan.clear.push(key);
      continue;
    }
    const parsed = SETTINGS[key].schema.safeParse(candidate);
    if (!parsed.success) {
      invalid.push({ key, issues: parsed.error.issues });
      continue;
    }
    const format = FORMAT[key];
    if (format && typeof parsed.data === 'string' && !format.pattern.test(parsed.data)) {
      invalid.push({ key, issues: [{ code: 'invalid_format', message: format.message, path: [] }] });
      continue;
    }
    if (!sameValue(parsed.data, await settings.get(key))) plan.set.push([key, parsed.data]);
  }

  if (invalid.length) throw errors.badRequest('Invalid setting values', { invalid });
  if (ownerOnly.length) throw errors.forbidden('Only the owner can change secret settings');
  if (envLocked.length) {
    throw new AppError(409, ErrorCodes.conflict, 'These settings are set by environment variables and cannot be changed here', {
      envOverridden: envLocked,
    });
  }
  return plan;
}

export const settingsRoutes: FastifyPluginAsyncZod = async (app) => {
  const onRequest = [app.authenticate, app.requireAdmin];

  app.get(
    '/admin/settings',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Runtime settings (secrets masked)',
        security: SECURED,
        response: { 200: AdminSettings },
      },
    },
    async () => settingsSnapshot(app),
  );

  app.patch(
    '/admin/settings',
    {
      onRequest,
      schema: {
        tags: ADMIN_TAGS,
        summary: 'Update runtime settings (secrets: owner only, empty string clears, mask ignored)',
        security: SECURED,
        body: AdminUpdateSettingsRequest,
        response: { 200: AdminSettings },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const settings = app.services.settings;
      const plan = await planChanges(app, request.body, actor.role === 'owner');

      // Collect the audit trail before writing (old values). Secret values are never recorded.
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const secrets: Record<string, 'updated' | 'cleared'> = {};
      for (const [key, value] of plan.set) {
        if (isSecretSetting(key)) secrets[key] = 'updated';
        else changes[key] = { from: await settings.get(key), to: value };
      }
      const clear: SettingKey[] = [];
      for (const key of plan.clear) {
        // Clearing an unset secret is a no-op.
        if (!isSet(await settings.get(key))) continue;
        secrets[key] = 'cleared';
        clear.push(key);
      }

      // One transaction: a failure part-way never leaves a half-saved form behind.
      await settings.setMany(Object.fromEntries(plan.set), { reset: clear });

      if (plan.set.length || clear.length) {
        await app.services.audit.record({
          actorUserId: actor.userId,
          action: 'admin.settings.update',
          targetType: 'settings',
          ip: actor.ip,
          meta: { changes, secrets },
        });
      }
      return settingsSnapshot(app);
    },
  );
};
