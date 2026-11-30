/** The identity an access token carries (`sub` / `pid` claims of the server's JWT). */
export interface AccessTokenIdentity {
  userId: string;
  /** null until a profile is selected. */
  profileId: string | null;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url → binary string, platform-neutral (no `atob` / `Buffer`); null for invalid input. */
function decodeBase64Url(input: string): string | null {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const raw of input.replace(/=+$/, '')) {
    const char = raw === '+' ? '-' : raw === '/' ? '_' : raw;
    const index = ALPHABET.indexOf(char);
    if (index < 0) return null;
    buffer = (buffer << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  return out;
}

function utf8(binary: string): string {
  try {
    return decodeURIComponent(
      Array.from(binary, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''),
    );
  } catch {
    return binary;
  }
}

/**
 * Reads (does not verify) the user and profile of a ViauCloudy access token, locally — no request. Null for
 * anything that is not a JWT with a `sub` claim: callers treat that as "unknown" and change nothing, and the
 * `HttpClient` never sends a request again with or for such a token.
 */
export function readAccessTokenIdentity(accessToken: string | null | undefined): AccessTokenIdentity | null {
  const payload = accessToken?.split('.')[1];
  if (!payload) return null;
  const json = decodeBase64Url(payload);
  if (json === null) return null;
  try {
    const claims = JSON.parse(utf8(json)) as { sub?: unknown; pid?: unknown } | null;
    if (!claims || typeof claims.sub !== 'string') return null;
    return { userId: claims.sub, profileId: typeof claims.pid === 'string' ? claims.pid : null };
  } catch {
    return null;
  }
}
