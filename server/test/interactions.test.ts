/** Replies, reactions and delete for everyone, between real clients over a real relay. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { KdfParams, MemoryKV, ObscuraClient, randomBytes } from '@obscura/core';

const KDF: KdfParams = { alg: 'argon2id', memoryKiB: 1024, iterations: 1, parallelism: 1 };
const dataDir = mkdtempSync(join(tmpdir(), 'obscura-interactions-'));
let app: Awaited<ReturnType<typeof buildApp>>;
let server: string;

beforeAll(async () => {
  app = await buildApp({ dataDir, maxBlobBytes: 1 << 20, envelopeTtlHours: 720, blobTtlHours: 336, trustProxy: false, hsts: false, logLevel: 'silent', registrationsPerIpHour: 1000 });
  await app.listen({ port: 0, host: '127.0.0.1' });
  server = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Lets tests send what the public API refuses to, as a modified client could. */
const raw = (c: ObscuraClient) => c as unknown as { sendPayload(to: string, p: unknown): Promise<unknown> };

async function couple() {
  const mk = async (name: string) => {
    const kv = new MemoryKV();
    return { kv, c: await ObscuraClient.create({ kv, server, name, passphrase: `${name}-passphrase-123`, kdf: KDF }) };
  };
  const [{ c: a }, { c: b, kv: bkv }] = [await mk('alice'), await mk('bob')];
  await b.addContact(a.inviteLink('https://chat.example'));
  await a.sync();
  const find = async (me: ObscuraClient, other: ObscuraClient, id: string) => (await me.messages(other.accountId)).find((m) => m.id === id);
  return { a, b, bkv, find };
}

it('replies point at the original message by ID', async () => {
  const { a, b, find } = await couple();
  const q = await a.sendText(b.accountId, 'Seven or eight?');
  await b.sync();
  const r = await b.sendText(a.accountId, 'Eight', q.id);
  await a.sync();
  expect(await find(a, b, r.id)).toMatchObject({ text: 'Eight', replyTo: q.id });
});

it('reactions can be added, changed and taken back, on either side', async () => {
  const { a, b, find } = await couple();
  const m = await a.sendText(b.accountId, 'We got the venue');
  await b.sync();
  const seen: string[] = [];
  a.on((e) => e.type === 'reaction' && seen.push(e.emoji));
  await b.react(a.accountId, m.id, '👍');
  await b.react(a.accountId, m.id, '❤️');
  await a.react(b.accountId, m.id, '😂');
  await a.sync();
  await b.sync();
  expect((await find(a, b, m.id))!.reactions).toMatchObject({ me: '😂', them: '❤️' });
  expect((await find(b, a, m.id))!.reactions).toMatchObject({ me: '❤️', them: '😂' });
  expect(seen).toEqual(['👍', '❤️']);
  await b.react(a.accountId, m.id, null);
  await a.sync();
  expect((await find(a, b, m.id))!.reactions!.them).toBeUndefined();
});

it('a late, older reaction does not replace a newer one, and only emoji are accepted', async () => {
  const { a, b, find } = await couple();
  const m = await a.sendText(b.accountId, 'hi');
  await b.sync();
  await raw(b).sendPayload(a.accountId, { t: 'react', id: m.id, e: '👍', ts: 2000 });
  await raw(b).sendPayload(a.accountId, { t: 'react', id: m.id, e: '😢', ts: 1000 });
  await raw(b).sendPayload(a.accountId, { t: 'react', id: m.id, e: '<b>pay me</b>', ts: 3000 });
  await a.sync();
  expect((await find(a, b, m.id))!.reactions!.them).toBe('👍');
  await expect(a.react(b.accountId, m.id, 'hello')).rejects.toThrow('Not an emoji');
});

it('delete for everyone erases text, reactions and unread count on both devices', async () => {
  const { a, b, find } = await couple();
  const m = await a.sendText(b.accountId, 'wrong chat');
  await b.sync();
  expect((await b.getContact(a.accountId))!.unread).toBe(1);
  await b.react(a.accountId, m.id, '😮');
  await a.sync();
  await a.deleteForEveryone(b.accountId, m.id);
  await b.sync();
  for (const left of [await find(a, b, m.id), await find(b, a, m.id)]) {
    expect(left!.deleted).toBe(true);
    expect(left!.text ?? left!.reactions ?? left!.crypto).toBeUndefined();
  }
  expect((await b.getContact(a.accountId))!.unread).toBe(0);
  await expect(b.react(a.accountId, m.id, '👍')).rejects.toThrow('no longer here');
});

it('voice messages carry their length and waveform, and bad values are cleaned', async () => {
  const { a, b, find } = await couple();
  const wave = Array.from({ length: 32 }, (_, i) => i % 16);
  const audio = randomBytes(9000);
  const m = await a.sendFile(b.accountId, audio, 'Voice message.webm', 'audio/webm', undefined, { duration: 24.5, wave });
  await b.sync();
  const got = (await find(b, a, m.id))!.file!;
  expect(got).toMatchObject({ state: 'ready', voice: { duration: 24.5, wave } });
  expect(await b.getFile(got.fileId)).toEqual(audio);
  const file = { blob: 'x', del: 'x', key: 'x', digest: 'x', size: 1, name: 'v', mime: 'audio/webm' };
  await raw(a).sendPayload(b.accountId, { t: 'msg', id: 'v1', ts: 1, file: { ...file, voice: { d: 1e9, w: [99, -5, 'x'] } } });
  await raw(a).sendPayload(b.accountId, { t: 'msg', id: 'v2', ts: 1, file: { ...file, mime: 'text/html', voice: { d: 5, w: [] } } });
  await b.sync();
  const v1 = (await find(b, a, 'v1'))!.file!.voice!;
  expect(v1.duration).toBe(300);
  expect(v1.wave).toHaveLength(32);
  expect(v1.wave.slice(0, 3)).toEqual([15, 0, 0]);
  expect((await find(b, a, 'v2'))!.file!.voice).toBeUndefined();
});

it('nobody can delete a message they did not write', async () => {
  const { a, b, find } = await couple();
  const m = await a.sendText(b.accountId, 'keep this');
  await b.sync();
  await expect(b.deleteForEveryone(a.accountId, m.id)).rejects.toThrow('Only your own');
  await raw(b).sendPayload(a.accountId, { t: 'delete', id: m.id });
  await a.sync();
  expect((await find(a, b, m.id))!.text).toBe('keep this');
});

it('a deletion that overtakes its message still wins', async () => {
  const { a, b, find } = await couple();
  await raw(a).sendPayload(b.accountId, { t: 'delete', id: 'early' });
  await raw(a).sendPayload(b.accountId, { t: 'msg', id: 'early', ts: Date.now(), text: 'should never show' });
  await b.sync();
  const left = await find(b, a, 'early');
  expect(left!.deleted).toBe(true);
  expect(left!.text).toBeUndefined();
  expect((await b.getContact(a.accountId))!.unread).toBe(0);
});

it('a photo deleted before or after download leaves no file behind', async () => {
  const { a, b, bkv, find } = await couple();
  const files = () => [...bkv.map.keys()].length;
  const start = files();
  // Both the message and its deletion are waiting, so the download starts after the deletion.
  const one = await a.sendFile(b.accountId, randomBytes(5000), 'a.png', 'image/png');
  await a.deleteForEveryone(b.accountId, one.id);
  await b.sync();
  expect((await find(b, a, one.id))!.deleted).toBe(true);
  const afterFirst = files();
  const two = await a.sendFile(b.accountId, randomBytes(5000), 'b.png', 'image/png');
  await b.sync();
  expect(files()).toBe(afterFirst + 1);
  await a.deleteForEveryone(b.accountId, two.id);
  await b.sync();
  expect(files()).toBe(afterFirst);
  expect(afterFirst - start).toBeLessThanOrEqual(1); // the message list itself
  expect((await find(b, a, two.id))!.file).toBeUndefined();
});
