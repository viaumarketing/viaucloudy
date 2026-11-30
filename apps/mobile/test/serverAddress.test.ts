import { describe, expect, it } from 'vitest';
import {
  checkServerAddress,
  displayHost,
  serverCandidates,
  ServerAddressProblem,
  serverStorageKey,
  toServerOrigin,
} from '../src/lib/serverAddress';

const systemInfo = {
  name: 'Home Cinema',
  version: '1.2.0',
  setupRequired: false,
  registrationOpen: false,
  billing: { enabled: false, publishableKey: null, currency: 'usd' },
  metadata: { tmdb: true, tvdb: false },
  publicUrl: 'https://watch.example.com',
  activationUrl: 'https://watch.example.com/activate',
};

type Answer = { status: number; body?: unknown } | 'offline';
function fakeFetch(answers: Record<string, Answer>) {
  const calls: string[] = [];
  const fetch = async (url: string) => {
    calls.push(url);
    const answer = answers[url] ?? 'offline';
    if (answer === 'offline') throw new TypeError('Network request failed');
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => {
        if (answer.body === undefined) throw new SyntaxError('Unexpected token <');
        return answer.body;
      },
    };
  };
  return { fetch, calls };
}

describe('toServerOrigin', () => {
  it('drops trailing slashes and a pasted API path', () => {
    expect(toServerOrigin(new URL('https://watch.example.com/'))).toBe('https://watch.example.com');
    expect(toServerOrigin(new URL('https://watch.example.com/api/v1/'))).toBe('https://watch.example.com');
    expect(toServerOrigin(new URL('http://nas.local:8080/vc/api'))).toBe('http://nas.local:8080/vc');
  });
});

describe('serverCandidates', () => {
  it('tries https first, then http, for an address without a scheme', () => {
    expect(serverCandidates('192.168.1.20:8080')).toEqual([
      'https://192.168.1.20:8080',
      'http://192.168.1.20:8080',
    ]);
  });

  it('keeps an explicit scheme and falls back from a page path to the origin', () => {
    expect(serverCandidates(' https://Watch.Example.com/browse ')).toEqual([
      'https://watch.example.com/browse',
      'https://watch.example.com',
    ]);
    expect(serverCandidates('http://nas.local:8080')).toEqual(['http://nas.local:8080']);
  });

  it('rejects empty input and other schemes', () => {
    expect(() => serverCandidates('   ')).toThrow(ServerAddressProblem);
    expect(() => serverCandidates('ftp://nas.local')).toThrowError(/https:\/\/ or http:\/\//);
  });
});

describe('checkServerAddress', () => {
  it('returns the first candidate that answers with system info', async () => {
    const { fetch, calls } = fakeFetch({
      'http://nas.local:8080/api/v1/system/info': { status: 200, body: systemInfo },
    });
    const result = await checkServerAddress('nas.local:8080', fetch);
    expect(result.url).toBe('http://nas.local:8080');
    expect(result.info.name).toBe('Home Cinema');
    expect(calls).toEqual([
      'https://nas.local:8080/api/v1/system/info',
      'http://nas.local:8080/api/v1/system/info',
    ]);
  });

  it('says "not a server" when something else answers, rather than "unreachable"', async () => {
    const { fetch } = fakeFetch({
      'https://example.com/api/v1/system/info': { status: 200, body: { hello: 'world' } },
    });
    await expect(checkServerAddress('example.com', fetch)).rejects.toMatchObject({
      reason: 'not_viaucloudy',
    });
  });

  it('reports an unreachable server', async () => {
    const { fetch } = fakeFetch({});
    await expect(checkServerAddress('offline.example', fetch)).rejects.toMatchObject({
      reason: 'unreachable',
    });
  });

  it('treats an HTML page or an error status as "not a server"', async () => {
    const { fetch } = fakeFetch({ 'https://web.example/api/v1/system/info': { status: 200 } });
    await expect(checkServerAddress('https://web.example', fetch)).rejects.toMatchObject({
      reason: 'not_viaucloudy',
    });
    const notFound = fakeFetch({ 'https://web.example/api/v1/system/info': { status: 404, body: {} } });
    await expect(checkServerAddress('https://web.example', notFound.fetch)).rejects.toMatchObject({
      reason: 'not_viaucloudy',
    });
  });
});

describe('labels and keys', () => {
  it('shows a short host', () => {
    expect(displayHost('https://watch.example.com')).toBe('watch.example.com');
    expect(displayHost('http://192.168.1.20:8080/vc')).toBe('192.168.1.20:8080/vc');
  });

  it('derives a SecureStore-safe key per server', () => {
    expect(serverStorageKey('https://Watch.Example.com:8443/vc')).toBe('watch.example.com_8443_vc');
    expect(serverStorageKey('https://a.example')).not.toBe(serverStorageKey('https://b.example'));
    expect(serverStorageKey('http://nas.local:8080')).toMatch(/^[a-z0-9._-]+$/);
  });
});
