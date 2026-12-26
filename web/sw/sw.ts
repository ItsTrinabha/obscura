/**
 * Offline app shell. Built into /sw.js by the plugin in ../vite.config.ts, which
 * prepends PRECACHE (the app's own files) and VERSION.
 *
 * It caches the app, never data: see src/sw-policy.ts for the allowlist.
 */
import { cacheable, CACHE_PREFIX, route, staleCaches } from '../src/sw-policy';

declare const PRECACHE: string[];
declare const VERSION: string;
declare const self: ServiceWorkerGlobalScope;

const CACHE = CACHE_PREFIX + VERSION;
const files = new Set(PRECACHE);
const NETWORK_WAIT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const path of PRECACHE) {
        const res = await fetch(new Request(path, { cache: 'reload', credentials: 'same-origin' }));
        if (cacheable(res)) await cache.put(path, res);
        else throw new Error(`could not cache ${path}`);
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of staleCaches(await caches.keys(), CACHE)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

/** Page loads: the network first, so updates arrive at once; the cached shell when offline or the server is asleep. */
async function shell(req: Request): Promise<Response> {
  const fallback = async () => (await caches.match('/', { cacheName: CACHE })) ?? Response.error();
  try {
    const net = fetch(req);
    const timer = new Promise<'slow'>((r) => setTimeout(() => r('slow'), NETWORK_WAIT_MS));
    const first = await Promise.race([net, timer]);
    if (first !== 'slow') return first;
    const cached = await caches.match('/', { cacheName: CACHE });
    return cached ?? (await net);
  } catch {
    return fallback();
  }
}

/** The app's own hashed files: from the cache, falling back to the network. */
async function asset(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  const cached = await caches.match(path, { cacheName: CACHE });
  return cached ?? fetch(req);
}

self.addEventListener('fetch', (event) => {
  const r = route(event.request, self.location.origin, files);
  if (r === 'shell') event.respondWith(shell(event.request));
  else if (r === 'asset') event.respondWith(asset(event.request));
  // 'network': not intercepted at all, the browser handles it as if there were no service worker.
});

/**
 * Notifications. The server's push has no body, and anything in one is ignored:
 * the notification never names a person or shows text, because the worker holds
 * no keys and the vault is locked when the app is closed.
 */
const NOTIFICATION = { title: 'Obscura', body: 'New message', tag: 'obscura-new-message' } as const;

self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification(NOTIFICATION.title, {
      body: NOTIFICATION.body,
      tag: NOTIFICATION.tag, // one notification however many arrive
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = open.find((c) => new URL(c.url).origin === self.location.origin);
      if (mine) await mine.focus();
      else await self.clients.openWindow('/');
    })(),
  );
});
