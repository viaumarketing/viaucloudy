import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import type { UserRole } from '@viaucloudy/contracts';

/**
 * Access tokens: short-lived HS256 JWTs sent as `Authorization: Bearer <token>`.
 * Claims: sub=userId, role, sid=sessionId, did=deviceId, pid=selected profileId (optional).
 */
export interface AccessClaims {
  sub: string;
  role: UserRole;
  sid: string;
  did: string;
  pid?: string | null;
}

/** Stream tokens authorise media requests (HLS playlists/segments, direct file, subtitles) via `?token=`. */
export interface StreamClaims {
  sub: string; // userId
  psid: string; // playback session id
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const STREAM_TOKEN_TTL_SECONDS = 12 * 60 * 60;
const ISSUER = 'viaucloudy';

export class TokenService {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  async signAccess(claims: AccessClaims, ttlSeconds = ACCESS_TOKEN_TTL_SECONDS): Promise<string> {
    const { sub, ...rest } = claims;
    return new SignJWT({ ...rest, typ: 'access' } as JWTPayload)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(sub)
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${ttlSeconds}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<AccessClaims> {
    const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, algorithms: ['HS256'] });
    if (payload.typ !== 'access' || typeof payload.sub !== 'string') throw new Error('Not an access token');
    return {
      sub: payload.sub,
      role: payload.role as UserRole,
      sid: String(payload.sid),
      did: String(payload.did),
      pid: (payload.pid as string | null | undefined) ?? null,
    };
  }

  async signStream(claims: StreamClaims, ttlSeconds = STREAM_TOKEN_TTL_SECONDS): Promise<string> {
    return new SignJWT({ psid: claims.psid, typ: 'stream' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${ttlSeconds}s`)
      .sign(this.key);
  }

  async verifyStream(token: string): Promise<StreamClaims> {
    const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, algorithms: ['HS256'] });
    if (payload.typ !== 'stream' || typeof payload.sub !== 'string') throw new Error('Not a stream token');
    return { sub: payload.sub, psid: String(payload.psid) };
  }
}
