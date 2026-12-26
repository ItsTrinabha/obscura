/** Typing and online status between real clients over a real relay: opt-in, mutual, never stored. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { ClientEvent, KdfParams, MemoryKV, ObscuraClient, Presence } from '@obscura/core';

const KDF: KdfParams = { alg: 'argon2id', memoryKiB: 1024, iterations: 1, parallelism: 1 };
const dataDir = mkdtempSync(join(tmpdir(), 'obscura-presence-'));
const pushes: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let server: string;
const open: ObscuraClient[] = [];

beforeAll(async () => {
  app = await buildApp({
    dataDir,
    maxBlobBytes: 1 << 20,
    envelopeTtlHours: 720,
    blobTtlHours: 336,
    trustProxy: false,
    hsts: false,
    logLevel: 'silent',
    registrationsPerIpHour: 1000,
    pushTransport: async (url) => (pushes.push(url), { status: 201 }),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  server = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => {
  for (const c of open) c.lock();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const envelopes = () => (app.db.prepare('SELECT COUNT(*) AS n FROM envelopes').get() as { n: number }).n;

async function online(c: ObscuraClient) {
  open.push(c);
  await c.connect({ realtime: true });
  for (let i = 0; i < 100 && !c.online; i++) await wait(20);
  c.setActive(true);
}

async function couple() {
  const mk = async (name: string) => ObscuraClient.create({ kv: new MemoryKV(), server, name, passphrase: `${name}-passphrase-123`, kdf: KDF });
  const a = await mk('alice');
  const b = await mk('bob');
  await b.addContact(a.inviteLink('https://chat.example'));
  await a.sync();
  await b.sendText(a.accountId, 'hi'); // so both sides hold each other's access key
  await a.sync();
  await b.sync();
  await online(a);
  await online(b);
  return { a, b };
}

/** Collects what one client learns about another. */
function watch(me: ObscuraClient, other: ObscuraClient) {
  const seen: Presence[] = [];
  me.on((e: ClientEvent) => e.type === 'presence' && e.contactId === other.accountId && seen.push(e.presence));
  return seen;
}

async function until(fn: () => boolean, ms = 3000) {
  for (let t = 0; t < ms && !fn(); t += 25) await wait(25);
  return fn();
}

async function settle(a: ObscuraClient, b: ObscuraClient) {
  for (let i = 0; i < 3; i++) {
    await a.sync();
    await b.sync();
  }
}

it('is off by default: nobody sees anything', async () => {
  const { a, b } = await couple();
  const seen = watch(b, a);
  a.typing(b.accountId);
  await wait(200);
  expect(a.sharingPresence).toBe(false);
  expect(seen).toEqual([]);
  expect(b.presence(a.accountId)).toEqual({ online: false, typing: false });
});

it('is mutual: sharing alone shows you nothing and sends nothing', async () => {
  const { a, b } = await couple();
  const seen = watch(b, a);
  const before = envelopes();
  await a.setPresenceSharing(true);
  await settle(a, b);
  a.typing(b.accountId);
  await wait(200);
  expect(seen).toEqual([]);
  expect(a.presence(b.accountId)).toEqual({ online: false, typing: false });
  expect(envelopes()).toBe(before); // the key went inside one ordinary message, already fetched
});

it('when both share: online, typing and idle arrive live, and are never stored or pushed', async () => {
  const { a, b } = await couple();
  await a.api.setPush('https://fcm.googleapis.com/fcm/send/presence-test-endpoint');
  await a.setPresenceSharing(true);
  await b.setPresenceSharing(true);
  await settle(a, b);
  expect(await until(() => b.presence(a.accountId).online)).toBe(true);
  expect(await until(() => a.presence(b.accountId).online)).toBe(true);

  const stored = envelopes();
  pushes.length = 0;
  b.typing(a.accountId);
  expect(await until(() => a.presence(b.accountId).typing)).toBe(true);
  b.stopTyping(a.accountId);
  expect(await until(() => !a.presence(b.accountId).typing)).toBe(true);
  b.setActive(false);
  expect(await until(() => !a.presence(b.accountId).online)).toBe(true);
  expect(envelopes()).toBe(stored);
  expect(pushes).toEqual([]);
});

it('stops when either side turns it off, and after blocking', async () => {
  const { a, b } = await couple();
  await a.setPresenceSharing(true);
  await b.setPresenceSharing(true);
  await settle(a, b);
  await until(() => a.presence(b.accountId).online);
  await b.setPresenceSharing(false);
  await settle(a, b);
  expect(await until(() => !a.presence(b.accountId).online)).toBe(true);
  const seen = watch(a, b);
  b.typing(a.accountId);
  await wait(200);
  expect(seen.some((p) => p.typing)).toBe(false);

  await b.setPresenceSharing(true);
  await settle(a, b);
  expect(await until(() => a.presence(b.accountId).online)).toBe(true);
  await a.blockContact(b.accountId);
  b.typing(a.accountId);
  await wait(200);
  expect(a.presence(b.accountId).typing).toBe(false);
});

it('signals are dropped for offline devices, and the answer does not say so', async () => {
  const { a, b } = await couple();
  await a.setPresenceSharing(true);
  await b.setPresenceSharing(true);
  await settle(a, b);
  const send = (to: string, key: string, body: Uint8Array) =>
    fetch(`${server}/v1/signals/${to}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-obscura-access': key }, body });
  const key = (a as unknown as { account: { accessKey: string } }).account.accessKey;
  const before = envelopes();
  expect((await send(a.accountId, key, new Uint8Array(200))).status).toBe(202); // a is connected
  a.lock();
  expect((await send(a.accountId, key, new Uint8Array(200))).status).toBe(202); // a is not: same answer
  expect(envelopes()).toBe(before);
  // Attacks: without the access key, too small, too big.
  expect((await send(a.accountId, 'A'.repeat(22), new Uint8Array(200))).status).toBe(401);
  expect((await send(b.accountId, key, new Uint8Array(200))).status).toBe(401);
  expect((await send(a.accountId, key, new Uint8Array(10))).status).toBe(400);
  expect((await send(a.accountId, key, new Uint8Array(4096))).status).toBe(413);
});

it('forged and replayed signals change nothing (attacks)', async () => {
  const { a, b } = await couple();
  await a.setPresenceSharing(true);
  await b.setPresenceSharing(true);
  await settle(a, b);
  await until(() => a.presence(b.accountId).online);
  b.setActive(false);
  await until(() => !a.presence(b.accountId).online);
  // Capture b's next signal as the server would see it, then replay it.
  const wire: Uint8Array[] = [];
  const api = b.api as unknown as { sendSignal: (to: string, k: Uint8Array, e: Uint8Array) => Promise<void> };
  const real = api.sendSignal.bind(b.api);
  api.sendSignal = async (to, k, e) => (wire.push(e), real(to, k, e));
  b.setActive(true);
  expect(await until(() => a.presence(b.accountId).online)).toBe(true);
  b.setActive(false);
  expect(await until(() => !a.presence(b.accountId).online)).toBe(true);
  const key = (a as unknown as { account: { accessKey: string } }).account.accessKey;
  const put = (body: Uint8Array) => fetch(`${server}/v1/signals/${a.accountId}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-obscura-access': key }, body });
  await put(wire[0]); // replay "online"
  const forged = wire[0].slice();
  forged[forged.length - 5] ^= 1;
  await put(forged);
  await put(new Uint8Array(300).fill(7));
  await wait(300);
  expect(a.presence(b.accountId).online).toBe(false);
});
