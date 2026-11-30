// Same cases as apps/mobile/test/serverAddress.test.ts: the three apps share copies of serverAddress.ts.
import { describe, expect, it } from 'vitest';
import {
  checkServerAddress,
  displayHost,
  isInsecureServerUrl,
  isLocalNetworkHost,
  legacyServerStorageKey,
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

  it('tries a public name with https only: no silent fallback to http', () => {
    expect(serverCandidates('watch.example.com')).toEqual(['https://watch.example.com']);
    expect(serverCandidates('watch.example.com:8443/browse')).toEqual([
      'https://watch.example.com:8443/browse',
      'https://watch.example.com:8443',
    ]);
    expect(serverCandidates('203.0.113.7:8080')).toEqual(['https://203.0.113.7:8080']);
    expect(serverCandidates('nas.tailnet.ts.net')).toEqual(['https://nas.tailnet.ts.net']);
  });

  it('still falls back to http for hosts on the home network', () => {
    for (const host of [
      '10.0.0.5',
      '172.20.1.2:8080',
      '127.0.0.1:8080',
      '169.254.10.1',
      '100.101.102.103:8080',
      'nas:8080',
      'nas.local:8080',
      'media.lan',
      'nas.home.arpa',
      'nas.internal',
      '[fd12:3456::1]:8080',
      '[fe80::1]',
      '[::1]:8080',
    ]) {
      expect(serverCandidates(host), host).toHaveLength(2);
      expect(serverCandidates(host)[1], host).toMatch(/^http:\/\//);
    }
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

  it('does not fall back to http for a public name when https does not answer', async () => {
    // An attacker on the network path drops port 443 and answers on port 80 with a relayed server.
    const { fetch, calls } = fakeFetch({
      'http://watch.example.com/api/v1/system/info': { status: 200, body: systemInfo },
    });
    await expect(checkServerAddress('watch.example.com', fetch)).rejects.toMatchObject({
      reason: 'unreachable',
    });
    expect(calls).toEqual(['https://watch.example.com/api/v1/system/info']);
  });

  it('honours an explicit http:// address (the screens confirm it as not secure)', async () => {
    const { fetch } = fakeFetch({
      'http://watch.example.com/api/v1/system/info': { status: 200, body: systemInfo },
    });
    const result = await checkServerAddress('http://watch.example.com', fetch);
    expect(result.url).toBe('http://watch.example.com');
    expect(isInsecureServerUrl(result.url)).toBe(true);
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
    expect(serverStorageKey('https://Watch.Example.com:8443/vc')).toBe('https_watch.example.com_3a8443_2fvc');
    expect(serverStorageKey('https://a.example')).not.toBe(serverStorageKey('https://b.example'));
    expect(serverStorageKey('http://nas.local:8080')).toMatch(/^[\w.-]+$/);
  });

  it('keys tokens by the exact origin: https and http of one host never share a session', () => {
    expect(serverStorageKey('https://watch.example.com')).not.toBe(serverStorageKey('http://watch.example.com'));
    expect(serverStorageKey('https://nas.local:8080')).not.toBe(serverStorageKey('http://nas.local:8080'));
    // Port vs path, and long addresses (no truncation) stay distinct too.
    expect(serverStorageKey('https://a.example:8443')).not.toBe(serverStorageKey('https://a.example/8443'));
    const long = `https://${'a'.repeat(90)}.example`;
    expect(serverStorageKey(`${long}/one`)).not.toBe(serverStorageKey(`${long}/two`));
  });

  it('lets only an https server take over a session stored by older versions (scheme-less key)', () => {
    expect(legacyServerStorageKey('https://Watch.Example.com:8443/vc')).toBe('watch.example.com_8443_vc');
    expect(legacyServerStorageKey('http://watch.example.com')).toBeNull();
    expect(legacyServerStorageKey('http://192.168.1.20:8080')).toBeNull();
  });
});

describe('insecure servers', () => {
  it('classifies home-network hosts', () => {
    expect(isLocalNetworkHost('192.168.1.20')).toBe(true);
    expect(isLocalNetworkHost('172.32.0.1')).toBe(false);
    expect(isLocalNetworkHost('100.128.0.1')).toBe(false);
    expect(isLocalNetworkHost('[2001:db8::1]')).toBe(false);
    expect(isLocalNetworkHost(new URL('http://[::ffff:192.168.1.20]').hostname)).toBe(true);
    expect(isLocalNetworkHost(new URL('http://[::ffff:8.8.8.8]').hostname)).toBe(false);
    expect(isLocalNetworkHost('watch.example.com')).toBe(false);
    expect(isLocalNetworkHost('local.example.com')).toBe(false);
  });

  it('flags http on a public name or address, not https or http at home', () => {
    expect(isInsecureServerUrl('http://watch.example.com')).toBe(true);
    expect(isInsecureServerUrl('http://203.0.113.7:8080')).toBe(true);
    expect(isInsecureServerUrl('https://watch.example.com')).toBe(false);
    expect(isInsecureServerUrl('http://192.168.1.20:8080')).toBe(false);
    expect(isInsecureServerUrl('http://nas.local:8080/vc')).toBe(false);
    expect(isInsecureServerUrl('')).toBe(false);
  });
});
