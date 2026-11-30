import { describe, expect, it } from 'vitest';
import { codeCharacters, displayUrl, formatCountdown, maskPassword } from '../src/lib/format';
import { detectTvPlatform, fallbackDeviceName, isFireTv } from '../src/lib/platform';
import { checkServerAddress, serverCandidates, serverStorageKey } from '../src/lib/serverAddress';
import { qrPath } from '../src/ui/qr';

describe('TV platform detection (capability profile + device list)', () => {
  it('tells Apple TV, Android TV and Fire TV apart', () => {
    expect(detectTvPlatform({ os: 'ios', isTV: true })).toBe('apple_tv');
    expect(detectTvPlatform({ os: 'android', isTV: true, manufacturer: 'Google', modelName: 'Chromecast' })).toBe('android_tv');
    expect(detectTvPlatform({ os: 'android', isTV: true, manufacturer: 'Amazon', modelName: 'AFTMM' })).toBe('fire_tv');
    expect(detectTvPlatform({ os: 'web', isTV: false })).toBe('web');
  });

  it('recognises Fire TV by its AFT model names, but not Fire tablets', () => {
    expect(isFireTv({ isTV: false, manufacturer: null, modelName: 'AFTKA' })).toBe(true);
    expect(isFireTv({ isTV: false, manufacturer: 'Amazon', modelName: 'KFTRWI' })).toBe(false);
    expect(isFireTv({ isTV: true, manufacturer: 'Amazon', modelName: 'Fire TV Omni' })).toBe(true);
  });

  it('names devices that report no name', () => {
    expect(fallbackDeviceName('fire_tv')).toBe('Fire TV');
    expect(fallbackDeviceName('apple_tv')).toBe('Apple TV');
  });
});

describe('sign-in display helpers', () => {
  it('shows the activation URL as something to type', () => {
    expect(displayUrl('https://watch.example.com/activate/')).toBe('watch.example.com/activate');
    expect(displayUrl('http://192.168.1.20:8080/activate')).toBe('192.168.1.20:8080/activate');
  });

  it('counts the code expiry down in minutes and seconds', () => {
    expect(formatCountdown(14 * 60_000 + 5_000)).toBe('14:05');
    expect(formatCountdown(999)).toBe('0:01');
    expect(formatCountdown(-5)).toBe('0:00');
  });

  it('splits the user code into tiles and masks passwords', () => {
    expect(codeCharacters('bcdf-gh23')).toEqual(['B', 'C', 'D', 'F', '-', 'G', 'H', '2', '3']);
    expect(maskPassword('secret')).toBe('••••••');
    expect(maskPassword('')).toBe('');
  });

  it('encodes the activation link as a QR code', () => {
    const { path, size } = qrPath('https://watch.example.com/activate?code=BCDF-GH23');
    expect(size).toBeGreaterThanOrEqual(25 + 4);
    expect(path.startsWith('M')).toBe(true);
    // The three finder patterns start at the corners (inside the 2-module quiet zone).
    expect(path).toContain('M2 2h7');
  });
});

describe('server address (first launch)', () => {
  it('tries https then http for a bare host and strips pasted API paths', () => {
    expect(serverCandidates('nas.local:8080')).toEqual(['https://nas.local:8080', 'http://nas.local:8080']);
    expect(serverCandidates('https://watch.example.com/api/v1/')).toEqual(['https://watch.example.com']);
    expect(() => serverCandidates('  ')).toThrow();
    expect(() => serverCandidates('ftp://x')).toThrow();
  });

  it('accepts the first address where a ViauCloudy server answers', async () => {
    const info = {
      name: 'Home Cinema',
      version: '1.0.0',
      setupRequired: false,
      registrationOpen: true,
      billing: { enabled: false, publishableKey: null, currency: 'usd' },
      metadata: { tmdb: false, tvdb: false },
      publicUrl: 'http://nas.local:8080',
      activationUrl: 'http://nas.local:8080/activate',
    };
    const fetch = async (url: string) => {
      if (url.startsWith('https://')) throw new TypeError('Network request failed');
      return { ok: true, status: 200, json: async () => info };
    };
    await expect(checkServerAddress('nas.local:8080', fetch)).resolves.toMatchObject({ url: 'http://nas.local:8080' });
    const notOurs = async () => ({ ok: true, status: 200, json: async () => ({ hello: 'world' }) });
    await expect(checkServerAddress('example.com', notOurs)).rejects.toMatchObject({ reason: 'not_viaucloudy' });
  });

  it('keeps one token entry per server', () => {
    expect(serverStorageKey('https://Watch.Example.com:8443')).toBe('https_watch.example.com_3a8443');
    expect(serverStorageKey('http://watch.example.com')).not.toBe(serverStorageKey('https://watch.example.com'));
  });
});
