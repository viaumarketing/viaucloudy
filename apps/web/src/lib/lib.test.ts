import { ApiError } from '@viaucloudy/api-client';
import { describe, expect, it } from 'vitest';
import { describeBrowser, loadDevice } from './device-identity';
import { describeError, fieldErrors } from './errors';
import { shouldRetryQuery } from './query-client';
import { endpointHasTmdbLogo, resolveTmdbLogo, tmdbLogoTarget } from './tmdb-logo';
import { isNotice, isWatchPath, loginHref, safeNext, withParams } from './routes';
import { validateEmail, validateNewPassword, validatePasswordConfirmation } from './validation';

describe('safeNext', () => {
  it('accepts same-origin paths with query strings', () => {
    expect(safeNext('/browse')).toBe('/browse');
    expect(safeNext('/title/abc?tab=episodes')).toBe('/title/abc?tab=episodes');
  });

  it.each([
    null,
    undefined,
    '',
    'browse',
    'https://evil.test/',
    '//evil.test',
    '/\\evil.test',
    'javascript:alert(1)',
    '/a\nb',
  ])('rejects %j', (value) => expect(safeNext(value)).toBeNull());

  it('never sends the user back to an auth page (loops)', () => {
    expect(safeNext('/login')).toBeNull();
    expect(safeNext('/signup?next=/browse')).toBeNull();
    expect(safeNext('/setup')).toBeNull();
  });

  it.each(['/./login', '/browse/../login', '/login/', '/%2e%2e/login?x=1', '/reset-password/.', '/a\u007f'])(
    'sees through path tricks: %j',
    (value) => expect(safeNext(value)).toBeNull(),
  );

  it('rejects paths that resolve to another host', () => {
    expect(safeNext('/.//evil.test/x')).toBeNull();
    expect(safeNext('/%2F%2Fevil.test')).toBe('/%2F%2Fevil.test'); // encoded: stays a path on this site
  });

  it.each(['/api/v1/auth/me', '/api', '/api/', '/browse/../api/v1/system/info', '/./api/v1/x?y=1'])(
    'never continues to an API endpoint (not a page): %j',
    (value) => expect(safeNext(value)).toBeNull(),
  );

  it('still accepts pages whose name merely starts with "api"', () => {
    expect(safeNext('/apis')).toBe('/apis');
  });
});

describe('isNotice', () => {
  it('accepts the known notices only', () => {
    expect(isNotice('session_expired')).toBe(true);
    expect(isNotice('welcome')).toBe(true);
    expect(isNotice('nope')).toBe(false);
    expect(isNotice(undefined)).toBe(false);
  });

  it.each(['toString', 'constructor', '__proto__', 'hasOwnProperty'])(
    'is not fooled by Object.prototype members: %j',
    (value) => expect(isNotice(value)).toBe(false),
  );
});

describe('url helpers', () => {
  it('builds query strings and skips empty values', () => {
    expect(withParams('/plans', { notice: 'welcome', next: null })).toBe('/plans?notice=welcome');
    expect(withParams('/profiles?manage=1', { next: '/browse' })).toBe('/profiles?manage=1&next=%2Fbrowse');
  });

  it('login links keep a useful next and the notice', () => {
    expect(loginHref('/my-list', 'signin_required')).toBe('/login?next=%2Fmy-list&notice=signin_required');
    expect(loginHref('/', null)).toBe('/login');
    expect(loginHref('//evil.test')).toBe('/login');
  });

  it('knows which paths belong to the streaming app', () => {
    expect(isWatchPath('/browse/shows')).toBe(true);
    expect(isWatchPath('/watch/1?episode=2')).toBe(true);
    expect(isWatchPath('/kids')).toBe(true);
    expect(isWatchPath('/account')).toBe(false);
    expect(isWatchPath('/admin')).toBe(false);
    expect(isWatchPath('/browser')).toBe(false);
  });
});

describe('shouldRetryQuery', () => {
  it('never retries client errors', () => {
    for (const status of [400, 401, 403, 404, 409, 429]) {
      expect(shouldRetryQuery(0, new ApiError(status, 'x', 'x'))).toBe(false);
    }
  });

  it('retries network failures and 5xx twice', () => {
    expect(shouldRetryQuery(0, new TypeError('Failed to fetch'))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError(503, 'internal_error', 'x'))).toBe(true);
    expect(shouldRetryQuery(2, new ApiError(503, 'internal_error', 'x'))).toBe(false);
  });
});

describe('device identity', () => {
  it.each([
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
      'Chrome on macOS',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      'Safari on iPhone',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
      'Firefox on Windows',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0',
      'Edge on Windows',
    ],
    ['curl/8.0', 'Browser'],
  ])('names %s', (ua, name) => expect(describeBrowser(ua)).toBe(name));

  it('persists a stable id and name per browser', () => {
    const first = loadDevice(window.localStorage, 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0');
    const second = loadDevice(window.localStorage, 'Mozilla/5.0 (Macintosh) Chrome/141.0');
    expect(second).toEqual(first);
    expect(first.name).toBe('Firefox on Linux');
  });

  it('works without storage and recovers from corrupted data', () => {
    expect(loadDevice(null, 'Chrome/1 (Android)').name).toBe('Chrome on Android');
    window.localStorage.setItem('viaucloudy.device', '{not json');
    expect(loadDevice(window.localStorage, 'Chrome/1 (Android)').id).toMatch(/.+/);
  });
});

describe('describeError', () => {
  it('maps API codes to friendly copy, with overrides', () => {
    expect(describeError(new ApiError(401, 'invalid_credentials', 'server text')).message).toBe(
      'The email or password is incorrect.',
    );
    expect(describeError(new ApiError(409, 'conflict', 'x'), { conflict: 'Name taken.' }).message).toBe(
      'Name taken.',
    );
    expect(describeError(new ApiError(500, 'weird', 'x'))).toMatchObject({ retryable: true, status: 500 });
  });

  it('says what a 429 limited and how long to wait (Retry-After)', () => {
    const login = new ApiError(429, 'rate_limited', 'Too many failed sign-in attempts. Try again later.', {
      retryAfterSeconds: 600,
    });
    expect(describeError(login, { rate_limited: 'Too many sign-in attempts.' }).message).toBe(
      'Too many failed sign-in attempts. Try again in 10 minutes.',
    );
    // Without a server message, the form's own copy (or the default) is the fallback.
    expect(describeError(new ApiError(429, 'rate_limited', 'rate_limited'), { rate_limited: 'Slow down.' }).message).toBe(
      'Slow down.',
    );
    expect(describeError(new ApiError(429, 'rate_limited', 'HTTP 429')).message).toBe(
      'Too many attempts. Wait a few minutes and try again.',
    );
  });

  it('never answers with an Object.prototype member for an odd error code', () => {
    for (const code of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(describeError(new ApiError(400, code, 'x')).message).toBe('That did not work. Try again.');
      expect(describeError(new ApiError(503, code, 'x')).message).toMatch(/server ran into a problem/);
    }
  });

  it('treats fetch TypeErrors as network problems', () => {
    expect(describeError(new TypeError('Failed to fetch'))).toMatchObject({ code: null, retryable: true });
  });

  it('extracts field errors from request validation and zod details', () => {
    const schema = new ApiError(400, 'validation_failed', 'x', [
      { instancePath: '/email', message: 'Invalid email address' },
      { instancePath: '/password', message: 'Too small' },
    ]);
    expect(fieldErrors(schema)).toEqual({ email: 'Invalid email address', password: 'Too small' });
    const zod = new ApiError(400, 'validation_failed', 'x', [{ path: ['name'], message: 'Required' }]);
    expect(fieldErrors(zod)).toEqual({ name: 'Required' });
    expect(fieldErrors(new ApiError(409, 'conflict', 'x'))).toEqual({});
  });

  it('ignores malformed validation details instead of throwing', () => {
    const junk = new ApiError(400, 'validation_failed', 'x', [
      null,
      'oops',
      42,
      { path: 'email', message: 'x' },
      { instancePath: 7, message: 'x' },
      { path: [0], message: 'Index' },
      { instancePath: '/email', message: 12 },
      { instancePath: '/email', message: 'Invalid email address' },
    ]);
    expect(fieldErrors(junk)).toEqual({ email: 'Invalid email address' });
    expect(fieldErrors(new ApiError(400, 'validation_failed', 'x', { not: 'a list' }))).toEqual({});
  });
});

describe('validation', () => {
  it('checks emails and passwords like the API contract', () => {
    expect(validateEmail('')).toMatch(/enter your email/i);
    expect(validateEmail('robin@')).toMatch(/valid email/i);
    expect(validateEmail(' robin@example.test ')).toBeNull();
    expect(validateNewPassword('short')).toMatch(/at least 8/);
    expect(validateNewPassword('long enough')).toBeNull();
    expect(validatePasswordConfirmation('a', 'b')).toMatch(/do not match/);
  });
});

describe('TMDB logo endpoint answer', () => {
  it('204 No Content (and error answers) mean "no logo"; a redirect or an image means there is one', () => {
    expect(endpointHasTmdbLogo({ status: 204, type: 'basic' })).toBe(false);
    expect(endpointHasTmdbLogo({ status: 404, type: 'basic' })).toBe(false);
    expect(endpointHasTmdbLogo({ status: 500, type: 'basic' })).toBe(false);
    // `fetch(…, { redirect: 'manual' })` in a browser: the 307 arrives as an opaque redirect with status 0.
    expect(endpointHasTmdbLogo({ status: 0, type: 'opaqueredirect' })).toBe(true);
    expect(endpointHasTmdbLogo({ status: 307 })).toBe(true);
    expect(endpointHasTmdbLogo({ status: 200, type: 'basic' })).toBe(true);
  });
});

describe('TMDB logo address', () => {
  it('accepts http(s) URLs and paths on this site', () => {
    expect(tmdbLogoTarget(' https://cdn.example.com/tmdb.svg ')).toBe('https://cdn.example.com/tmdb.svg');
    expect(tmdbLogoTarget('http://nas.local:8080/logo.png')).toBe('http://nas.local:8080/logo.png');
    expect(tmdbLogoTarget('/attribution/tmdb.svg')).toBe('/attribution/tmdb.svg');
  });

  it('ignores anything that is not a plain image address', () => {
    for (const bad of [undefined, null, '', '   ', 'javascript:alert(1)', 'data:image/svg+xml,<svg/>', '//evil.example/x.svg',
      '/\\evil.example', 'tmdb.svg', 'ftp://example.com/x.svg', 'https://example.com/a\r\nSet-Cookie: x=1']) {
      expect(tmdbLogoTarget(bad)).toBeNull();
    }
  });

  it('prefers the runtime setting over the build-time one', () => {
    expect(resolveTmdbLogo({ TMDB_LOGO_URL: 'https://a.example/t.svg', NEXT_PUBLIC_TMDB_LOGO_URL: '/b.svg' })).toBe('https://a.example/t.svg');
    expect(resolveTmdbLogo({ TMDB_LOGO_URL: '  ', NEXT_PUBLIC_TMDB_LOGO_URL: '/b.svg' })).toBe('/b.svg');
    expect(resolveTmdbLogo({ TMDB_LOGO_URL: 'nonsense', NEXT_PUBLIC_TMDB_LOGO_URL: undefined })).toBeNull();
  });
});
