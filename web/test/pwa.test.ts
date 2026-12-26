import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { cacheable, route, staleCaches } from '../src/sw-policy';
import { SW_URL, swScriptUrl } from '../src/pwa';

const ORIGIN = 'https://chat.example';
const files = new Set(['/', '/assets/index-abc.js', '/manifest.webmanifest', '/icons/icon-192.png']);
const get = (path: string, mode = 'no-cors') => ({ url: ORIGIN + path, method: 'GET', mode });
const res = (over: Partial<{ ok: boolean; status: number; type: string; cc: string }> = {}) => ({
  ok: over.ok ?? true,
  status: over.status ?? 200,
  type: over.type ?? 'basic',
  headers: { get: (n: string) => (n === 'cache-control' ? over.cc ?? null : null) },
});

describe('service worker policy', () => {
  it('serves page loads from the shell and the app files from the cache', () => {
    expect(route(get('/', 'navigate'), ORIGIN, files)).toBe('shell');
    expect(route(get('/some/deep/link', 'navigate'), ORIGIN, files)).toBe('shell');
    expect(route(get('/assets/index-abc.js'), ORIGIN, files)).toBe('asset');
    expect(route(get('/manifest.webmanifest'), ORIGIN, files)).toBe('asset');
  });

  it('never intercepts the API, encrypted blobs or anything not in the app', () => {
    for (const path of ['/v1/messages', '/v1/blobs/AAAAAAAAAAAAAAAAAAAAAA', '/v1/accounts/me', '/v1/ws', '/v1', '/unknown.js'])
      expect(route(get(path), ORIGIN, files)).toBe('network');
    // Even a page load of an API path is left alone, so it can never be answered from the cache.
    expect(route(get('/v1/accounts/me', 'navigate'), ORIGIN, files)).toBe('network');
  });

  it('cannot be tricked into handling API paths, other sites or writes (attacks)', () => {
    expect(route(get('/%761/messages', 'navigate'), ORIGIN, files)).toBe('network');
    expect(route(get('/%76%31/blobs/x'), ORIGIN, files)).toBe('network');
    expect(route(get('/%E0%A4%A', 'navigate'), ORIGIN, files)).toBe('network'); // malformed escape
    expect(route(get('/assets/../v1/messages'), ORIGIN, files)).toBe('network'); // URL resolves the dots
    expect(route(get('/assets/index-abc.js?v=1'), ORIGIN, files)).toBe('network');
    expect(route({ url: 'https://evil.example/assets/index-abc.js', method: 'GET' }, ORIGIN, files)).toBe('network');
    expect(route({ url: ORIGIN + '/', method: 'POST', mode: 'navigate' }, ORIGIN, files)).toBe('network');
    expect(route({ url: 'not a url', method: 'GET' }, ORIGIN, files)).toBe('network');
  });

  it('caches only complete, same-origin, storable answers', () => {
    expect(cacheable(res())).toBe(true);
    expect(cacheable(res({ cc: 'public, max-age=0' }))).toBe(true);
    expect(cacheable(res({ cc: 'no-store' }))).toBe(false);
    expect(cacheable(res({ cc: 'private, No-Store' }))).toBe(false);
    expect(cacheable(res({ status: 206 }))).toBe(false);
    expect(cacheable(res({ ok: false, status: 404 }))).toBe(false);
    expect(cacheable(res({ type: 'opaque' }))).toBe(false);
    expect(cacheable(res({ type: 'opaqueredirect', ok: false, status: 0 }))).toBe(false);
  });

  it('removes older app versions and nothing else', () => {
    expect(staleCaches(['obscura-shell-old', 'obscura-shell-new', 'something-else'], 'obscura-shell-new')).toEqual(['obscura-shell-old']);
  });
});

describe('install', () => {
  it('the Trusted Types policy can name only the service worker', () => {
    expect(swScriptUrl(SW_URL)).toBe('/sw.js');
    for (const bad of ['/sw.js?x', 'https://evil.example/sw.js', '/assets/index.js', 'data:text/javascript,alert(1)', ' /sw.js'])
      expect(() => swScriptUrl(bad)).toThrow();
  });

  it('the manifest is valid and its icons exist', () => {
    const m = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
    expect(m.start_url).toBe('/');
    expect(m.display).toBe('standalone');
    expect(m.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
    for (const i of m.icons) expect(readFileSync(new URL('../public' + i.src, import.meta.url)).length).toBeGreaterThan(0);
  });
});
