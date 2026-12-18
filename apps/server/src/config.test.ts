import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { testConfig } from '../test/helpers';
import { buildApp } from './app';
import { fastifyTrustProxy, loadConfig, parseTrustProxy, withoutBlankValues, type TrustProxy } from './config';
import { createDb } from './db/client';

const env = (TRUST_PROXY?: string) => ({ NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), ...(TRUST_PROXY === undefined ? {} : { TRUST_PROXY }) });

describe('TRUST_PROXY', () => {
  it('parses booleans, hop counts and address lists', () => {
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy(' TRUE ')).toBe(true);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('127.0.0.1')).toEqual(['127.0.0.1']);
    expect(parseTrustProxy('10.0.0.0/8, 172.18.0.0/16,::1,fd00::/8,loopback')).toEqual(['10.0.0.0/8', '172.18.0.0/16', '::1', 'fd00::/8', 'loopback']);
  });

  it('rejects anything else', () => {
    for (const bad of ['maybe', '10.0.0.0/33', '::/129', '300.1.1.1', '10.0.0.1/8/8', 'caddy', '1.5', '-1', ',', '10.0.0.0/abc', '0.0.0.0/0', '::/0', '']) {
      expect(parseTrustProxy(bad), bad).toBeNull();
    }
    expect(() => loadConfig(env('somewhere'))).toThrow(/TRUST_PROXY|hop count/);
    expect(() => loadConfig(env('0.0.0.0/0'))).toThrow(/TRUST_PROXY|hop count/);
  });

  it('only accepts lists Fastify can compile (a bad entry fails as a config error, not at start-up)', () => {
    for (const raw of ['127.0.0.1', '10.0.0.0/8,172.18.0.0/16', '::1', 'fd00::/8', '::ffff:10.0.0.0/104', '1.2.3.4/1', '2001:db8::/32', 'loopback,linklocal,uniquelocal']) {
      const parsed = parseTrustProxy(raw);
      expect(parsed, raw).not.toBeNull();
      expect(() => Fastify({ trustProxy: fastifyTrustProxy(parsed!) }), raw).not.toThrow();
    }
  });

  it('defaults to trusting the proxy (dev) and reads the env var', () => {
    expect(loadConfig(env()).trustProxy).toBe(true);
    expect(loadConfig(env('1')).trustProxy).toBe(1);
    expect(loadConfig(env('false')).trustProxy).toBe(false);
    expect(loadConfig(env('192.168.1.2,10.0.0.0/8')).trustProxy).toEqual(['192.168.1.2', '10.0.0.0/8']);
  });

  /** request.ip as Fastify computes it for `setting`, for a request from `remoteAddress` with `xff`. */
  async function clientIp(setting: TrustProxy, remoteAddress: string, xff?: string): Promise<string> {
    const app = Fastify({ trustProxy: fastifyTrustProxy(setting) });
    app.get('/ip', async (request) => ({ ip: request.ip }));
    const res = await app.inject({ method: 'GET', url: '/ip', remoteAddress, headers: xff ? { 'x-forwarded-for': xff } : {} });
    await app.close();
    return res.json<{ ip: string }>().ip;
  }

  it('maps each form onto Fastify', async () => {
    const xff = '198.51.100.9, 203.0.113.7';
    // true: every hop is believed (the left-most address wins).
    expect(await clientIp(true, '10.0.0.2', xff)).toBe('198.51.100.9');
    expect(await clientIp(false, '10.0.0.2', xff)).toBe('10.0.0.2');
    // One hop: the proxy's own entry (the right-most) is the client; anything a client prepended is ignored.
    expect(await clientIp(1, '10.0.0.2', xff)).toBe('203.0.113.7');
    expect(await clientIp(2, '10.0.0.2', xff)).toBe('198.51.100.9');
    expect(await clientIp(1, '10.0.0.2')).toBe('10.0.0.2');
    // Address lists: only listed peers may forward.
    expect(await clientIp(['10.0.0.0/8'], '10.0.0.2', xff)).toBe('203.0.113.7');
    expect(await clientIp(['10.0.0.0/8'], '192.168.1.5', xff)).toBe('192.168.1.5');
    expect(await clientIp(['loopback'], '127.0.0.1', xff)).toBe('203.0.113.7');
  });

  it('TRUST_PROXY=1 from the environment (docker-compose behind Caddy) trusts exactly one hop', async () => {
    const config = loadConfig({ ...env('1'), DATABASE_URL: testConfig().databaseUrl });
    expect(config.trustProxy).toBe(1);
    const db = createDb(config.databaseUrl, { max: 1 });
    const app = await buildApp({ config, db, jobs: 'inline', logger: false });
    app.get('/__ip', async (request) => ({ ip: request.ip }));
    try {
      const ip = async (remoteAddress: string, xff?: string) =>
        (await app.inject({ method: 'GET', url: '/__ip', remoteAddress, headers: xff ? { 'x-forwarded-for': xff } : {} })).json<{ ip: string }>().ip;
      // Caddy replaces X-Forwarded-For with the one address it verified: that is the client.
      expect(await ip('172.18.0.5', '203.0.113.50')).toBe('203.0.113.50');
      // Addresses a client prepended itself (spoofing) are ignored: only Caddy's right-most entry counts.
      expect(await ip('172.18.0.5', '1.2.3.4, 203.0.113.50')).toBe('203.0.113.50');
      expect(await ip('172.18.0.5', '10.9.9.9, 1.2.3.4, 203.0.113.50')).toBe('203.0.113.50');
      // Without the header the peer itself is the client.
      expect(await ip('172.18.0.5')).toBe('172.18.0.5');
    } finally {
      await app.close();
      await db.close();
    }
  });

  it('is what the app is built with', async () => {
    const config = testConfig({ trustProxy: 1 });
    const db = createDb(config.databaseUrl, { max: 1 });
    const app = await buildApp({ config, db, jobs: 'inline', logger: false });
    app.get('/__ip', async (request) => ({ ip: request.ip }));
    try {
      const res = await app.inject({ method: 'GET', url: '/__ip', remoteAddress: '172.18.0.5', headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.50' } });
      expect(res.json()).toEqual({ ip: '203.0.113.50' });
    } finally {
      await app.close();
      await db.close();
    }
  });
});

describe('blank environment variables', () => {
  const base = { NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(40), CONFIG_DIR: '/tmp/vc-config-test' };

  it('withoutBlankValues drops empty and whitespace-only values only', () => {
    expect(withoutBlankValues({ A: '', B: '  ', C: 'x', D: undefined, E: ' y ', F: '0' })).toEqual({ C: 'x', E: ' y ', F: '0' });
  });

  it('a blank KEY= line means "not set": defaults apply instead of a start-up crash', () => {
    const blanks = {
      HOST: '',
      PORT: '',
      LOG_LEVEL: '',
      PUBLIC_URL: '',
      MEDIA_ROOTS: '',
      CORS_ORIGINS: ' ',
      TRUST_PROXY: '',
      JOBS_ENABLED: '',
      HW_ACCEL: '',
      VAAPI_DEVICE: '',
      AUTH_RATE_LIMIT_PER_MINUTE: '',
      API_DOCS: '',
      TMDB_API_KEY: '',
      // Left over in the .env of a ViauCloudy install: ignored.
      STRIPE_SECRET_KEY: '',
      SMTP_URL: '',
    };
    const config = loadConfig({ ...base, ...blanks });
    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 4000,
      logLevel: 'info',
      publicUrl: 'http://localhost:8080',
      mediaRoots: ['/media'],
      corsOrigins: [],
      trustProxy: true,
      jobsEnabled: true,
      vaapiDevice: '/dev/dri/renderD128',
      authRateLimits: { login: 10_000 },
      apiDocs: true,
    });
    expect(config.envOverrides).toMatchObject({ HW_ACCEL: undefined, TMDB_API_KEY: undefined, SMTP_URL: undefined });
    expect(config.envOverrides).not.toHaveProperty('STRIPE_SECRET_KEY');
  });

  it('a blank JWT_SECRET falls back to the generated secret file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vc-config-'));
    const config = loadConfig({ NODE_ENV: 'test', CONFIG_DIR: dir, JWT_SECRET: '' });
    expect(config.jwtSecret.length).toBeGreaterThanOrEqual(32);
    expect(readFileSync(path.join(dir, 'secret.key'), 'utf8').trim()).toBe(config.jwtSecret);
  });

  it('API_DOCS: the public API reference is on unless switched off', () => {
    expect(loadConfig(base).apiDocs).toBe(true);
    for (const on of ['true', 'TRUE', '1', 'yes', 'on']) expect(loadConfig({ ...base, API_DOCS: on }).apiDocs, on).toBe(true);
    for (const off of ['false', 'False', '0', 'no', 'off']) expect(loadConfig({ ...base, API_DOCS: off }).apiDocs, off).toBe(false);
  });

  it('set values are still validated', () => {
    expect(() => loadConfig({ ...base, HW_ACCEL: 'cuda' })).toThrow();
    expect(() => loadConfig({ ...base, PUBLIC_URL: 'not a url' })).toThrow();
    expect(() => loadConfig({ ...base, JWT_SECRET: 'short' })).toThrow();
    expect(loadConfig({ ...base, HW_ACCEL: 'vaapi', AUTH_RATE_LIMIT_PER_MINUTE: '20' })).toMatchObject({
      envOverrides: { HW_ACCEL: 'vaapi' },
      authRateLimits: { login: 20, register: 10 },
    });
  });
});
