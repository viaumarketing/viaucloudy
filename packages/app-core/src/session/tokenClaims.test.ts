import { describe, expect, it } from 'vitest';
import { IDS, makeJwt } from '../../test/fixtures';
import { readAccessTokenIdentity } from './tokenClaims';

describe('readAccessTokenIdentity', () => {
  it('reads the user and profile of an access token', () => {
    expect(readAccessTokenIdentity(makeJwt({ pid: IDS.kids }))).toEqual({
      userId: IDS.user,
      profileId: IDS.kids,
    });
    expect(readAccessTokenIdentity(makeJwt({ pid: null }))).toEqual({ userId: IDS.user, profileId: null });
  });

  it('decodes standard base64 / padded payloads and UTF-8 claims', () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'u-1', pid: 'p-1', name: 'Zoë ☁' })).toString('base64');
    expect(readAccessTokenIdentity(`x.${payload}.y`)).toEqual({ userId: 'u-1', profileId: 'p-1' });
  });

  it('returns null for anything that is not a readable JWT', () => {
    for (const token of [
      null,
      undefined,
      '',
      'opaque-token',
      'a.!!!.c',
      `a.${Buffer.from('[]').toString('base64url')}.c`,
    ])
      expect(readAccessTokenIdentity(token)).toBeNull();
    expect(readAccessTokenIdentity(`a.${Buffer.from('{"pid":"p"}').toString('base64url')}.c`)).toBeNull();
  });
});
