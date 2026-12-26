/** The built service worker, run against a fake browser: what it caches and what it shows. */
import { beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { sameKey } from '../src/notify';

type Listener = (e: Record<string, unknown>) => void;
const listeners: Record<string, Listener> = {};
const shown: { title: string; options: Record<string, unknown> }[] = [];
const opened: string[] = [];

beforeAll(async () => {
  const out = await build({
    entryPoints: [fileURLToPath(new URL('../sw/sw.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'iife',
    define: { PRECACHE: JSON.stringify(['/', '/assets/app.js']), VERSION: '"test"' },
  });
  const self = {
    location: { origin: 'https://chat.example' },
    addEventListener: (type: string, fn: Listener) => (listeners[type] = fn),
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => void shown.push({ title, options }) },
    clients: { matchAll: async () => [], openWindow: async (u: string) => void opened.push(u), claim: async () => undefined },
    skipWaiting: async () => undefined,
  };
  runInNewContext(out.outputFiles[0].text, { self, URL, Set, Promise, setTimeout, caches: { match: async () => 'cached', keys: async () => [] }, fetch: () => Promise.reject(new Error('offline')) });
});

/** A fake event; returns whatever the worker handed to respondWith / waitUntil. */
function fire(type: string, extra: Record<string, unknown>) {
  let responded: unknown = null;
  const waits: Promise<unknown>[] = [];
  listeners[type]({ ...extra, respondWith: (r: unknown) => (responded = r), waitUntil: (p: Promise<unknown>) => waits.push(p) });
  return { responded, done: Promise.all(waits) };
}

describe('built service worker', () => {
  it('leaves the API, blobs and other sites alone', async () => {
    for (const url of ['https://chat.example/v1/messages', 'https://chat.example/v1/blobs/AAAAAAAAAAAAAAAAAAAAAA', 'https://chat.example/%761/keys/x', 'https://evil.example/assets/app.js'])
      expect(fire('fetch', { request: { url, method: 'GET', mode: 'cors' } }).responded).toBeNull();
    const app = fire('fetch', { request: { url: 'https://chat.example/assets/app.js', method: 'GET', mode: 'no-cors' } }).responded;
    expect(await app).toBe('cached');
  });

  it('shows only "New message", whatever a push contains (attack: a forged payload)', async () => {
    const forged = { json: () => ({ title: 'Bob', body: 'the launch code is 1234' }), text: () => 'Bob: the launch code is 1234' };
    await fire('push', { data: forged }).done;
    await fire('push', { data: null }).done;
    expect(shown).toHaveLength(2);
    for (const n of shown) {
      expect(n.title).toBe('Obscura');
      expect(n.options.body).toBe('New message');
      expect(JSON.stringify(n)).not.toMatch(/Bob|launch|1234/);
      expect(n.options.tag).toBe('obscura-new-message');
    }
  });

  it('opens the app when the notification is pressed', async () => {
    let closed = false;
    await fire('notificationclick', { notification: { close: () => (closed = true) } }).done;
    expect(closed).toBe(true);
    expect(opened).toEqual(['/']);
  });
});

describe('push subscription key', () => {
  it('a subscription for an earlier server key is replaced', () => {
    const key = new Uint8Array([4, 1, 2, 3]);
    expect(sameKey(new Uint8Array([4, 1, 2, 3]).buffer, key)).toBe(true);
    expect(sameKey(new Uint8Array([4, 1, 2, 9]).buffer, key)).toBe(false);
    expect(sameKey(new Uint8Array([4, 1, 2]).buffer, key)).toBe(false);
    expect(sameKey(null, key)).toBe(false);
  });
});
