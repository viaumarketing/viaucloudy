import { inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppConfig } from '../config';
import type { Db } from '../db/client';
import { settings as settingsTable } from '../db/schema';

/** Longest Terms / Privacy text (characters of Markdown). */
export const LEGAL_TEXT_MAX = 100_000;
/** An http(s) URL (never javascript: / data: — clients render it as a link), or '' for none. */
const publicUrlOrEmpty = z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(2_000)]);

/**
 * Registry of runtime settings. Add new keys here (never read the settings table directly).
 *  - `secret: true`  → masked by the admin API and never sent to clients.
 *  - `env`           → environment variable that overrides the stored value.
 *  - `public: true`  → safe to expose via GET /system/info.
 */
export const SETTINGS = {
  'server.name': { schema: z.string().min(1).max(60), default: 'ViauCloudy', public: true },
  'registration.open': { schema: z.boolean(), default: true, public: true },
  'metadata.tmdbApiKey': { schema: z.string(), default: '', secret: true, env: 'TMDB_API_KEY' },
  'metadata.tvdbApiKey': { schema: z.string(), default: '', secret: true, env: 'TVDB_API_KEY' },
  'metadata.tvdbPin': { schema: z.string(), default: '', secret: true, env: 'TVDB_PIN' },
  'metadata.language': { schema: z.string().min(2).max(5), default: 'en' },
  'metadata.country': { schema: z.string().length(2), default: 'US' },
  'billing.stripeSecretKey': { schema: z.string(), default: '', secret: true, env: 'STRIPE_SECRET_KEY' },
  'billing.stripeWebhookSecret': { schema: z.string(), default: '', secret: true, env: 'STRIPE_WEBHOOK_SECRET' },
  'billing.stripePublishableKey': { schema: z.string(), default: '', public: true, env: 'STRIPE_PUBLISHABLE_KEY' },
  'billing.currency': { schema: z.string().length(3), default: 'usd', public: true },
  /** Stripe Tax on Checkout (automatic_tax + required billing address). Needs Stripe Tax set up in the Stripe account. */
  'billing.automaticTax': { schema: z.boolean(), default: false },
  // Legal pages (GET /system/legal): the operator's own texts, or links to where they are published.
  'legal.operatorName': { schema: z.string().max(200), default: '', public: true },
  'legal.contactEmail': { schema: z.union([z.literal(''), z.email().max(254)]), default: '', public: true },
  'legal.termsMarkdown': { schema: z.string().max(LEGAL_TEXT_MAX), default: '', public: true },
  'legal.termsUrl': { schema: publicUrlOrEmpty, default: '', public: true },
  'legal.privacyMarkdown': { schema: z.string().max(LEGAL_TEXT_MAX), default: '', public: true },
  'legal.privacyUrl': { schema: publicUrlOrEmpty, default: '', public: true },
  'mail.smtpUrl': { schema: z.string(), default: '', secret: true, env: 'SMTP_URL' },
  'mail.from': { schema: z.string(), default: 'ViauCloudy <no-reply@localhost>', env: 'MAIL_FROM' },
  'transcoding.hwAccel': {
    schema: z.enum(['none', 'vaapi', 'qsv', 'nvenc', 'videotoolbox']),
    default: 'none',
    env: 'HW_ACCEL',
  },
  'transcoding.maxConcurrent': { schema: z.number().int().min(1).max(32), default: 3 },
  'transcoding.preset': {
    schema: z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']),
    default: 'veryfast',
  },
  'transcoding.segmentSeconds': { schema: z.number().int().min(2).max(10), default: 6 },
  'transcoding.allowHevcOutput': { schema: z.boolean(), default: false },
  /** Never send the original file: every stream is converted (smaller, steady bitrate for slow networks / Wi-Fi TVs). */
  'transcoding.alwaysTranscode': { schema: z.boolean(), default: false, env: 'ALWAYS_TRANSCODE' },
  /** Highest quality of those always-converted streams (the plan and the viewer may cap lower). */
  'transcoding.alwaysTranscodeMaxQuality': { schema: z.enum(['480p', '720p', '1080p', '2160p']), default: '1080p' },
  'playback.heartbeatTimeoutSeconds': { schema: z.number().int().min(30).max(900), default: 120 },
  'playback.completedThreshold': { schema: z.number().min(0.5).max(1), default: 0.9 },
  /** Find skip-intro / credits markers in new episodes (chapters, else audio shared with other episodes). */
  'library.detectMarkers': { schema: z.boolean(), default: true },
} as const satisfies Record<
  string,
  { schema: z.ZodTypeAny; default: unknown; secret?: boolean; public?: boolean; env?: string }
>;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]['schema']>;

export const isSecretSetting = (key: SettingKey): boolean => 'secret' in SETTINGS[key] && !!SETTINGS[key].secret;
export const isPublicSetting = (key: SettingKey): boolean => 'public' in SETTINGS[key] && !!SETTINGS[key].public;
export const settingFromEnv = (key: SettingKey): string | undefined =>
  'env' in SETTINGS[key] ? (SETTINGS[key] as { env: string }).env : undefined;

/** Cached, typed access to runtime settings with env overrides. */
export class SettingsService {
  private cache = new Map<SettingKey, unknown>();
  private loaded = false;

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
  ) {}

  private envOverride(key: SettingKey): unknown {
    const envName = settingFromEnv(key);
    if (!envName) return undefined;
    const raw = (this.config.envOverrides as Record<string, string | undefined>)[envName];
    if (raw === undefined || raw === '') return undefined;
    return raw;
  }

  /** True when the current value comes from an environment variable (admin UI shows it read-only). */
  isEnvOverridden(key: SettingKey): boolean {
    return this.envOverride(key) !== undefined;
  }

  async load(): Promise<void> {
    const rows = await this.db.select().from(settingsTable);
    this.cache.clear();
    for (const row of rows) {
      if (row.key in SETTINGS) {
        const parsed = SETTINGS[row.key as SettingKey].schema.safeParse(row.value);
        if (parsed.success) this.cache.set(row.key as SettingKey, parsed.data);
      }
    }
    this.loaded = true;
  }

  async get<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
    const env = this.envOverride(key);
    if (env !== undefined) return env as SettingValue<K>;
    if (!this.loaded) await this.load();
    return (this.cache.has(key) ? this.cache.get(key) : SETTINGS[key].default) as SettingValue<K>;
  }

  async getMany<K extends SettingKey>(keys: readonly K[]): Promise<{ [P in K]: SettingValue<P> }> {
    const out = {} as { [P in K]: SettingValue<P> };
    for (const k of keys) out[k] = await this.get(k);
    return out;
  }

  /** Validates and persists. Throws ZodError on invalid values. */
  async set<K extends SettingKey>(key: K, value: SettingValue<K>): Promise<void> {
    const parsed = SETTINGS[key].schema.parse(value);
    await this.db
      .insert(settingsTable)
      .values({ key, value: parsed })
      .onConflictDoUpdate({ target: settingsTable.key, set: { value: parsed, updatedAt: new Date() } });
    this.cache.set(key, parsed);
  }

  /**
   * All-or-nothing update: validates every value first (one ZodError listing every invalid key, paths prefixed
   * with the key; `undefined` values are skipped), then upserts them and deletes the `reset` keys (back to their
   * defaults) in one transaction.
   * The cache changes only after the commit, so a failure leaves both the table and the cache as they were.
   */
  async setMany(
    values: Partial<{ [K in SettingKey]: SettingValue<K> }>,
    opts: { reset?: readonly SettingKey[] } = {},
  ): Promise<void> {
    const parsed: Array<[SettingKey, unknown]> = [];
    const issues: z.core.$ZodIssue[] = [];
    for (const [rawKey, raw] of Object.entries(values)) {
      // `{ key: undefined }` (e.g. an optional form field spread in) leaves that setting alone, like an absent key.
      if (raw === undefined) continue;
      if (!Object.prototype.hasOwnProperty.call(SETTINGS, rawKey)) {
        issues.push({ code: 'custom', message: `Unknown setting "${rawKey}"`, path: [rawKey], input: raw });
        continue;
      }
      const key = rawKey as SettingKey;
      const result = SETTINGS[key].schema.safeParse(raw);
      if (result.success) parsed.push([key, result.data]);
      else issues.push(...result.error.issues.map((issue) => ({ ...issue, path: [key, ...issue.path] })));
    }
    const reset = [...new Set(opts.reset ?? [])];
    for (const key of reset) {
      if (parsed.some(([k]) => k === key)) issues.push({ code: 'custom', message: 'Cannot set and reset the same setting', path: [key], input: undefined });
    }
    if (issues.length) throw new z.ZodError(issues);
    if (parsed.length === 0 && reset.length === 0) return;

    const now = new Date();
    await this.db.transaction(async (tx) => {
      if (parsed.length) {
        await tx
          .insert(settingsTable)
          .values(parsed.map(([key, value]) => ({ key, value })))
          .onConflictDoUpdate({ target: settingsTable.key, set: { value: sql`excluded.value`, updatedAt: now } });
      }
      if (reset.length) await tx.delete(settingsTable).where(inArray(settingsTable.key, reset));
    });
    for (const [key, value] of parsed) this.cache.set(key, value);
    for (const key of reset) this.cache.delete(key);
  }

  async reset(keys: SettingKey[]): Promise<void> {
    if (keys.length === 0) return;
    await this.db.delete(settingsTable).where(inArray(settingsTable.key, keys));
    for (const k of keys) this.cache.delete(k);
  }
}
