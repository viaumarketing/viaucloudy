import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { testConfig } from '../test/helpers';
import { buildApp } from './app';
import { fastifyTrustProxy, loadConfig, parseTrustProxy, type TrustProxy } from './config';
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
    for (const bad of ['maybe', '10.0.0.0/33', '::/129', '300.1.1.1', '10.0.0.1/8/8', 'caddy', '1.5', '-1', ',', '10.0.0.0/abc']) {
      expect(parseTrustProxy(bad), bad).toBeNull();
    }
    expect(() => loadConfig(env('somewhere'))).toThrow(/TRUST_PROXY|hop count/);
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
