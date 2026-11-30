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
 * The URLs to try for an address, in order. Without a scheme: https, and — only for a host on the home network
 * (`192.168.1.20:8080`, `nas.local:8080`, `nas`, see `isLocalNetworkHost`) — then http. A public name
 * (`watch.example.com`) is tried with https only: falling back to http there would let anyone on the network
 * path (public Wi-Fi, …) block https and collect the password over http. An explicit `http://` is honoured
 * (the screens confirm it first, see `isInsecureServerUrl`). A pasted page of the web app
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
    const url = parseUrl(`https://${raw}`);
    const https = withPath(url);
    urls = isLocalNetworkHost(url.hostname)
      ? [...https, ...https.map((u) => u.replace(/^https:/, 'http:'))]
      : https;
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

/**
 * True for a host on the home / local network, where plain http is expected (a NAS without a certificate):
 * private, loopback, link-local and CGNAT (Tailscale) IPv4 addresses; IPv6 loopback, unique-local (fc00::/7) and
 * link-local (fe80::/10) addresses; single-label names (`nas`, `localhost`); and the local-only suffixes `.local`,
 * `.lan`, `.home.arpa`, `.internal` and `.localhost`. Everything else is a public name. Takes `URL.hostname`
 * (IPv6 in brackets, IPv4 already normalised by the URL parser).
 */
export function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (host.startsWith('[') || host.includes(':')) return isLocalIpv6(host.replace(/^\[|\]$/g, ''));
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) return isLocalIpv4(Number(v4[1]), Number(v4[2]));
  if (!host.includes('.')) return true;
  return /\.(local|lan|home\.arpa|internal|localhost)$/.test(host);
}

function isLocalIpv4(a: number, b: number): boolean {
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isLocalIpv6(address: string): boolean {
  if (address === '::1') return true;
  // IPv4-mapped (::ffff:192.168.1.20, which the URL parser writes as ::ffff:c0a8:114).
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mapped) {
    const high = parseInt(mapped[1]!, 16);
    return isLocalIpv4(high >> 8, high & 0xff);
  }
  const first = /^([0-9a-f]{1,4}):/.exec(address);
  if (!first) return false;
  const group = parseInt(first[1]!, 16);
  return (group & 0xfe00) === 0xfc00 || (group & 0xffc0) === 0xfe80;
}

/**
 * True for a server reached over plain http on a public name or address: the password and tokens would cross the
 * internet unencrypted. The screens ask before connecting to one and show a "Not secure" badge while it is used.
 * http on the home network (`isLocalNetworkHost`) is not flagged.
 */
export function isInsecureServerUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' && !isLocalNetworkHost(parsed.hostname);
  } catch {
    return false;
  }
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

/**
 * A SecureStore-safe key suffix for a server (letters, digits, ".", "-", "_"): the exact server URL, scheme
 * included, so tokens never move between servers — nor between `https://` and `http://` of one host, where a
 * session issued over https would otherwise be sent in clear text. Injective (every other character becomes
 * `_` + its hex code) and never truncated: `https://watch.example.com:8443/vc` → `https_watch.example.com_3a8443_2fvc`.
 */
export function serverStorageKey(url: string): string {
  const lower = url.toLowerCase();
  const scheme = /^(https?):\/\//.exec(lower);
  const escape = (value: string) =>
    value.replace(/[^a-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return scheme ? `${scheme[1]}_${escape(lower.slice(scheme[0].length))}` : escape(lower);
}

/**
 * The key suffix older app versions used, which dropped the scheme (`watch.example.com_8443_vc`), so the
 * sessions of `https://` and `http://` of one host shared it. Only an https server may take over (and move) such
 * an entry; an http server never inherits it (null), since the tokens may have been issued over https.
 */
export function legacyServerStorageKey(url: string): string | null {
  if (!/^https:\/\//i.test(url)) return null;
  return url
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/[^a-z0-9.-]+/g, '_')
    .slice(0, 80);
}
