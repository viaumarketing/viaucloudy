import { SystemInfo } from '@viaucloudy/contracts';

/**
 * Turning what someone typed (with the remote) into the "Server address" field into a server origin, and checking that a
 * ViauCloudy server answers there (GET /api/v1/system/info). Pure (unit tested). Copied from the Android TV / Apple TV app (apps/tv).
 */

export type ServerAddressError =
  /** Nothing typed, or not a host name / URL. */
  | 'invalid'
  /** Not http(s), e.g. ftp:// */
  | 'unsupported_scheme'
  /** No answer at all (DNS, offline, TLS, timeout). */
  | 'unreachable'
  /** Something answered, but not a ViauCloudy server. */
  | 'not_viaucloudy';

export class ServerAddressProblem extends Error {
  constructor(
    readonly reason: ServerAddressError,
    message: string,
  ) {
    super(message);
    this.name = 'ServerAddressProblem';
  }
}

/**
 * The server base URL of a URL: up to a pasted `/api` or `/api/v1` segment, without trailing slashes
 * (`https://watch.example.com/api/v1/` → `https://watch.example.com`).
 */
export function toServerOrigin(url: URL): string {
  const pathName = url.pathname.replace(/\/+$/, '');
  const apiIndex = pathName.search(/\/api(\/v1)?(\/|$)/);
  const base = apiIndex >= 0 ? pathName.slice(0, apiIndex) : pathName;
  return `${url.protocol}//${url.host}${base}`;
}

/**
 * The URLs to try for an address, in order. Without a scheme: https first, then http (a NAS on the home
 * network: `192.168.1.20:8080`, `nas.local:8080`). A pasted page of the web app
 * (`https://watch.example.com/browse`) falls back to the bare origin.
 */
export function serverCandidates(input: string): string[] {
  const raw = input.trim().replace(/\s+/g, '');
  if (!raw) throw new ServerAddressProblem('invalid', 'Enter the address of your server.');
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw);
  const withPath = (url: URL) => [toServerOrigin(url), `${url.protocol}//${url.host}`];
  let urls: string[];
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme !== 'http' && scheme !== 'https')
      throw new ServerAddressProblem('unsupported_scheme', 'Use an address that starts with https:// or http://.');
    urls = withPath(parseUrl(raw));
  } else {
    const https = withPath(parseUrl(`https://${raw}`));
    urls = [...https, ...https.map((u) => u.replace(/^https:/, 'http:'))];
  }
  return [...new Set(urls)];
}

function parseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ServerAddressProblem('invalid', 'That does not look like a server address.');
  }
  if (!url.hostname || /[\s<>]/.test(url.hostname))
    throw new ServerAddressProblem('invalid', 'That does not look like a server address.');
  return url;
}

export interface CheckedServer {
  url: string;
  info: SystemInfo;
}

type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** GET {url}/api/v1/system/info and validate the answer. */
export async function fetchServerInfo(url: string, fetchImpl: FetchLike, timeoutMs = 8000): Promise<SystemInfo> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await fetchImpl(`${url}/api/v1/system/info`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
  } catch {
    throw new ServerAddressProblem('unreachable', 'The server did not answer.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new ServerAddressProblem('not_viaucloudy', 'No media server answered at that address.');
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ServerAddressProblem('not_viaucloudy', 'No media server answered at that address.');
  }
  const parsed = SystemInfo.safeParse(body);
  if (!parsed.success)
    throw new ServerAddressProblem('not_viaucloudy', 'No media server answered at that address.');
  return parsed.data;
}

/**
 * Tries every candidate of `input` and returns the first server that answers. The most helpful error wins:
 * "something answered but it is not a server" beats "nothing answered".
 */
export async function checkServerAddress(input: string, fetchImpl: FetchLike): Promise<CheckedServer> {
  const candidates = serverCandidates(input);
  let lastError: ServerAddressProblem | null = null;
  for (const url of candidates) {
    try {
      return { url, info: await fetchServerInfo(url, fetchImpl) };
    } catch (error) {
      const problem =
        error instanceof ServerAddressProblem
          ? error
          : new ServerAddressProblem('unreachable', 'The server did not answer.');
      if (!lastError || problem.reason === 'not_viaucloudy') lastError = problem;
    }
  }
  throw lastError ?? new ServerAddressProblem('unreachable', 'The server did not answer.');
}

/** Short, human form of a server URL for labels ("watch.example.com", "192.168.1.20:8080"). */
export function displayHost(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return url;
  }
}

/** A SecureStore-safe key suffix for a server (tokens of different servers never mix). */
export function serverStorageKey(url: string): string {
  return url
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9.-]+/g, '_')
    .slice(0, 80);
}
