/**
 * What the service worker may touch. Kept free of browser globals so it can be tested.
 *
 * The rule is an allowlist: only the files of the app itself (listed at build time) and
 * page loads are answered from the cache. Everything under /v1/ (keys, sealed envelopes,
 * encrypted blobs) always goes to the network untouched, and nothing the app decrypts
 * ever passes through here: decrypted media lives in blob: URLs, which service workers
 * never see.
 */
export type Route = 'shell' | 'asset' | 'network';

export interface RequestLike {
  url: string;
  method: string;
  mode?: string;
}

export interface ResponseLike {
  ok: boolean;
  status: number;
  type: string;
  headers: { get(name: string): string | null };
}

export const CACHE_PREFIX = 'obscura-shell-';

export function route(req: RequestLike, origin: string, precache: ReadonlySet<string>): Route {
  if (req.method !== 'GET') return 'network';
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return 'network';
  }
  if (url.origin !== origin) return 'network';
  const path = url.pathname;
  // Percent-encoded tricks (/%761/...) must not sneak an API path past the check.
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return 'network';
  }
  if (path.startsWith('/v1/') || path === '/v1' || decoded.startsWith('/v1/') || decoded === '/v1') return 'network';
  if (req.mode === 'navigate') return 'shell';
  if (!url.search && precache.has(path)) return 'asset';
  return 'network';
}

/** Only complete, same-origin, storable answers go into the cache. */
export function cacheable(res: ResponseLike): boolean {
  if (!res.ok || res.status !== 200 || res.type !== 'basic') return false;
  const cc = (res.headers.get('cache-control') ?? '').toLowerCase();
  return !/\bno-store\b/.test(cc);
}

/** Old app versions are removed when a new one takes over. */
export function staleCaches(names: readonly string[], current: string): string[] {
  return names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== current);
}
