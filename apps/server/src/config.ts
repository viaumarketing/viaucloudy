import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const list = z
  .string()
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

/**
 * Which peers may report the client address / protocol / host (X-Forwarded-For, -Proto, -Host):
 *  - `true`: every peer (the default — dev, or a server only reachable through its reverse proxy).
 *  - `false` (or `0`): nobody; request.ip is the TCP peer.
 *  - a hop count `N`: the N nearest hops, whatever their address. docker-compose uses `1` (Caddy is the only
 *    hop and the server port is not published). Only safe when clients cannot reach the server directly.
 *  - a comma-separated list of IPs / CIDRs (and proxy-addr's `loopback`, `linklocal`, `uniquelocal`): only
 *    proxies at those addresses, e.g. `TRUST_PROXY=172.18.0.0/16,loopback`. Prefixes are 1..32 / 1..128
 *    (proxy-addr refuses `/0`; trusting everyone is `true`).
 */
export type TrustProxy = boolean | number | string[];

const TRUST_PROXY_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isAddressOrCidr(entry: string): boolean {
  if (TRUST_PROXY_RANGES.has(entry)) return true;
  const [address, prefix, ...rest] = entry.split('/');
  const family = isIP(address ?? '');
  if (!family || rest.length) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  const bits = Number(prefix);
  return bits >= 1 && bits <= (family === 4 ? 32 : 128);
}

/** Parses TRUST_PROXY (see `TrustProxy`). Null when the value is none of the accepted forms. */
export function parseTrustProxy(raw: string): TrustProxy | null {
  const value = raw.trim().toLowerCase();
  if (['true', 'yes', 'on'].includes(value)) return true;
  if (['false', 'no', 'off'].includes(value)) return false;
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    return hops === 0 ? false : Number.isSafeInteger(hops) ? hops : null;
  }
  const entries = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return entries.length && entries.every(isAddressOrCidr) ? entries : null;
}

/**
 * The value for Fastify's `trustProxy` option. A hop count becomes a function: Fastify 5 treats a bare number
 * as "trust nobody" (it cannot check the peer), while proxy-addr calls the function with each address's hop.
 */
export function fastifyTrustProxy(setting: TrustProxy): boolean | string[] | ((address: string, hop: number) => boolean) {
  if (typeof setting === 'number') return (_address, hop) => hop < setting;
  return setting;
}

const trustProxy = z.string().transform((raw, ctx): TrustProxy => {
  const parsed = parseTrustProxy(raw);
  if (parsed === null) {
    ctx.addIssue({ code: 'custom', message: 'Expected true, false, a hop count or a comma-separated list of IPs/CIDRs' });
    return z.NEVER;
  }
  return parsed;
});

/**
 * Process configuration (environment variables). Everything that an admin may change at runtime
 * lives in the `settings` table instead (see services/settings.ts); env vars override settings.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/viaucloudy'),
  /** Public base URL of the whole site (storefront + API), e.g. https://watch.example.com. */
  PUBLIC_URL: z.string().url().default('http://localhost:8080'),
  /** Persistent app data: image cache, generated secrets, logs. Mounted volume on the NAS. */
  CONFIG_DIR: z.string().default(path.resolve('.data/config')),
  /** Scratch space for HLS transcodes. Fast disk / tmpfs recommended. */
  TRANSCODE_DIR: z.string().default(path.resolve('.data/transcode')),
  /** Comma-separated roots that libraries may point at (security boundary for the folder browser). */
  MEDIA_ROOTS: list.default(['/media']),
  /** HS256 secret for access/stream tokens. Auto-generated into CONFIG_DIR/secret.key when unset. */
  JWT_SECRET: z.string().min(32).optional(),
  CORS_ORIGINS: list.default([]),
  /** See `TrustProxy`. */
  TRUST_PROXY: trustProxy.default(true),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  /** Run background jobs (scans, metadata refresh). Disable to run an API-only replica. */
  JOBS_ENABLED: bool.default(true),
  // Optional env overrides for runtime settings (take precedence over the settings table):
  TMDB_API_KEY: z.string().optional(),
  TVDB_API_KEY: z.string().optional(),
  TVDB_PIN: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  HW_ACCEL: z.enum(['none', 'vaapi', 'qsv', 'nvenc', 'videotoolbox']).optional(),
  VAAPI_DEVICE: z.string().default('/dev/dri/renderD128'),
  /** Per-IP requests per minute for login / device-code (register & forgot-password get half). */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).optional(),
  /** Serve the OpenAPI reference at /api/docs and /api/docs/json (public). `false` switches both routes off. */
  API_DOCS: bool.default(true),
});

export type Env = z.infer<typeof EnvSchema>;

export interface AppConfig {
  env: Env['NODE_ENV'];
  host: string;
  port: number;
  logLevel: Env['LOG_LEVEL'];
  databaseUrl: string;
  publicUrl: string;
  configDir: string;
  transcodeDir: string;
  mediaRoots: string[];
  jwtSecret: string;
  corsOrigins: string[];
  trustProxy: TrustProxy;
  ffmpegPath: string;
  ffprobePath: string;
  jobsEnabled: boolean;
  vaapiDevice: string;
  /** Per-IP, per-minute limits for the public auth endpoints (very relaxed under NODE_ENV=test). */
  authRateLimits: AuthRateLimits;
  /** Serve the public OpenAPI reference (`/api/docs`, `/api/docs/json`); `API_DOCS=false` turns it off. */
  apiDocs: boolean;
  /** Raw env so the settings service can apply env overrides. */
  envOverrides: Pick<
    Env,
    | 'TMDB_API_KEY'
    | 'TVDB_API_KEY'
    | 'TVDB_PIN'
    | 'STRIPE_SECRET_KEY'
    | 'STRIPE_WEBHOOK_SECRET'
    | 'STRIPE_PUBLISHABLE_KEY'
    | 'SMTP_URL'
    | 'MAIL_FROM'
    | 'HW_ACCEL'
  >;
}

export interface AuthRateLimits {
  login: number;
  register: number;
  passwordForgot: number;
  deviceCode: number;
}

function authRateLimits(env: Env): AuthRateLimits {
  // Tests hammer these endpoints from one IP; they opt into strict limits via config overrides instead.
  const perMinute = env.AUTH_RATE_LIMIT_PER_MINUTE ?? (env.NODE_ENV === 'test' ? 10_000 : 10);
  const half = Math.max(1, Math.ceil(perMinute / 2));
  return { login: perMinute, register: half, passwordForgot: half, deviceCode: perMinute };
}

function resolveJwtSecret(env: Env, configDir: string): string {
  if (env.JWT_SECRET) return env.JWT_SECRET;
  const file = path.join(configDir, 'secret.key');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(configDir, { recursive: true });
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

/**
 * The environment without blank values: a `KEY=` (or whitespace-only) line in `.env` means "not set", so the
 * default applies instead of failing validation (`HW_ACCEL=`, `PUBLIC_URL=`, `JWT_SECRET=` ...).
 */
export function withoutBlankValues(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== '') out[key] = value;
  }
  return out;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env, overrides: Partial<AppConfig> = {}): AppConfig {
  const env = EnvSchema.parse(withoutBlankValues(source));
  const configDir = path.resolve(env.CONFIG_DIR);
  const transcodeDir = path.resolve(env.TRANSCODE_DIR);
  const config: AppConfig = {
    env: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    databaseUrl: env.DATABASE_URL,
    publicUrl: env.PUBLIC_URL.replace(/\/+$/, ''),
    configDir,
    transcodeDir,
    mediaRoots: env.MEDIA_ROOTS.map((p) => path.resolve(p)),
    jwtSecret: overrides.jwtSecret ?? resolveJwtSecret(env, configDir),
    corsOrigins: env.CORS_ORIGINS,
    trustProxy: env.TRUST_PROXY,
    ffmpegPath: env.FFMPEG_PATH,
    ffprobePath: env.FFPROBE_PATH,
    jobsEnabled: env.JOBS_ENABLED,
    vaapiDevice: env.VAAPI_DEVICE,
    authRateLimits: authRateLimits(env),
    apiDocs: env.API_DOCS,
    envOverrides: {
      TMDB_API_KEY: env.TMDB_API_KEY,
      TVDB_API_KEY: env.TVDB_API_KEY,
      TVDB_PIN: env.TVDB_PIN,
      STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: env.STRIPE_WEBHOOK_SECRET,
      STRIPE_PUBLISHABLE_KEY: env.STRIPE_PUBLISHABLE_KEY,
      SMTP_URL: env.SMTP_URL,
      MAIL_FROM: env.MAIL_FROM,
      HW_ACCEL: env.HW_ACCEL,
    },
  };
  return { ...config, ...overrides };
}
