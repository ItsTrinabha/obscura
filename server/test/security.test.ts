/** Regression tests for the security review: each one is an attack that used to work. */
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, ServerConfig } from '../src/app.js';
import { concat, KdfParams, MemoryKV, ObscuraClient, openRandom, randomBytes, utf8 } from '@obscura/core';

const KDF: KdfParams = { alg: 'argon2id', memoryKiB: 1024, iterations: 1, parallelism: 1 };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

async function relay(over: Partial<ServerConfig> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'obscura-sec-'));
  const app = await buildApp({ dataDir, maxBlobBytes: 4 << 20, envelopeTtlHours: 720, blobTtlHours: 336, trustProxy: false, hsts: false, logLevel: 'silent', registrationsPerIpHour: 1000, ...over });
  await app.listen({ port: 0, host: '127.0.0.1' });
  cleanups.push(async () => {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { app, server: `http://127.0.0.1:${(app.server.address() as { port: number }).port}` };
}
async function couple(server: string) {
  const mk = async (name: string) => {
    const kv = new MemoryKV();
    return { kv, c: await ObscuraClient.create({ kv, server, name, passphrase: `${name}-passphrase-123`, kdf: KDF }) };
  };
  const a = await mk('alice');
  const b = await mk('bob');
  await b.c.addContact(a.c.inviteLink('https://x'));
  await a.c.sync();
  return { a, b };
}

/** Records anyone could read from a stolen device: encrypted under an all-zero key. */
function readableWithoutPassphrase(kv: MemoryKV): string[] {
  const out: string[] = [];
  for (const [slot, v] of kv.map) {
    try {
      out.push(new TextDecoder().decode(openRandom(new Uint8Array(32), v, concat(utf8('OBSCURA-RECORD|'), utf8(slot)))));
    } catch {
      /* properly encrypted */
    }
  }
  return out;
}

it('locking in the middle of work never writes records under a wiped key', async () => {
  const { server } = await relay();
  const { a, b } = await couple(server);
  await b.c.sendText(a.c.accountId, 'secret while locking');
  const jobs = [a.c.sync(), a.c.sendText(b.c.accountId, 'my own secret'), a.c.maintainPreKeys()];
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 1));
  a.c.lock();
  await Promise.allSettled(jobs);
  await new Promise((r) => setTimeout(r, 200));
  expect(readableWithoutPassphrase(a.kv)).toEqual([]);
});

it('unlocking removes records an older version left under a wiped key', async () => {
  const { server } = await relay();
  const { a } = await couple(server);
  const { sealRandom, wipedKeySlot } = await import('@obscura/core');
  const slot = wipedKeySlot('contacts');
  await a.kv.put(slot, sealRandom(new Uint8Array(32), utf8('left behind'), concat(utf8('OBSCURA-RECORD|'), utf8(slot))));
  expect(readableWithoutPassphrase(a.kv)).toEqual(['left behind']);
  a.c.lock();
  await ObscuraClient.unlock({ kv: a.kv, passphrase: 'alice-passphrase-123' });
  expect(readableWithoutPassphrase(a.kv)).toEqual([]);
});

it('a second tab takes over, so one message key is never used twice', async () => {
  const { server } = await relay();
  const { a, b } = await couple(server);
  let told = false;
  a.c.on((e) => (told ||= e.type === 'taken-over'));
  const tab2 = await ObscuraClient.unlock({ kv: a.kv, passphrase: 'alice-passphrase-123' });
  const [one, two] = await Promise.allSettled([a.c.sendText(b.c.accountId, 'from tab one'), tab2.sendText(b.c.accountId, 'from tab two')]);
  expect(one.status).toBe('rejected');
  expect(two.status).toBe('fulfilled');
  expect(told).toBe(true);
  // The old tab must not consume messages either.
  await b.c.sendText(a.c.accountId, 'for the new tab');
  await a.c.sync().catch(() => undefined);
  await tab2.sync();
  expect((await tab2.messages(b.c.accountId)).at(-1)!.text).toBe('for the new tab');
});

it('rate limits cannot be dodged with a forged X-Forwarded-For', async () => {
  const run = async (over: Partial<ServerConfig>, headers: (i: number) => Record<string, string>) => {
    const { app } = await relay({ registrationsPerIpHour: 3, ...over });
    const s: number[] = [];
    for (let i = 0; i < 5; i++) s.push((await app.inject({ method: 'POST', url: '/v1/accounts', headers: { 'content-type': 'application/json', ...headers(i) }, payload: '{}' })).statusCode);
    return s;
  };
  const limited = [400, 400, 400, 429, 429];
  expect(await run({ trustProxy: 1 }, (i) => ({ 'x-forwarded-for': `1.2.3.${i}, 9.9.9.9` }))).toEqual(limited);
  expect(await run({ trustProxy: 1, clientIpHeader: 'cf-connecting-ip' }, (i) => ({ 'x-forwarded-for': `1.2.3.${i}`, 'cf-connecting-ip': '9.9.9.9' }))).toEqual(limited);
  // One IPv6 customer owns billions of addresses in the same /64.
  expect(await run({ trustProxy: 1, clientIpHeader: 'cf-connecting-ip' }, (i) => ({ 'cf-connecting-ip': `2001:db8:1:2::${i + 1}` }))).toEqual(limited);
  expect(await run({ trustProxy: 1, clientIpHeader: 'cf-connecting-ip' }, (i) => ({ 'cf-connecting-ip': `2001:db8:1:${i + 1}::1` }))).toEqual([400, 400, 400, 400, 400]);
});

it('uploads from strangers are refused before the file is received', async () => {
  const { server } = await relay();
  const { a } = await couple(server);
  const { connect } = await import('node:net');
  // Announce 3 MB but send none of it: a server that waits for the body would never answer.
  const ask = (extra: string) =>
    new Promise<string>((resolve, reject) => {
      const s = connect(Number(new URL(server).port), '127.0.0.1', () => s.write(`POST /v1/blobs HTTP/1.1\r\nHost: x\r\nContent-Type: application/octet-stream\r\nContent-Length: 3000000\r\n${extra}\r\n`));
      s.once('data', (d) => (resolve(d.toString().slice(9, 12)), s.destroy()));
      s.setTimeout(3000, () => (reject(new Error('server waited for the body')), s.destroy()));
    });
  expect(await ask('')).toBe('401');
  const fake = `${a.c.accountId}.${Date.now()}.${'A'.repeat(22)}.${'A'.repeat(86)}`;
  expect(await ask(`x-obscura-auth: ${fake}\r\nx-obscura-digest: ${'0'.repeat(64)}\r\n`)).toBe('401');
  await expect(a.c.api.uploadBlob(randomBytes(5 << 20))).rejects.toThrow('too large');
  expect((await a.c.api.uploadBlob(randomBytes(3 << 20))).id).toHaveLength(22);
});

it('storage has a ceiling', async () => {
  const { server } = await relay({ maxStorageBytes: 100_000 });
  const { a } = await couple(server);
  await a.c.api.uploadBlob(randomBytes(80_000));
  await expect(a.c.api.uploadBlob(randomBytes(80_000))).rejects.toThrow('storage is full');
});

it('a flooded mailbox is delivered in small batches and is capped', async () => {
  const { server } = await relay();
  const { a, b } = await couple(server);
  const key = new Uint8Array(Buffer.from((b.c as unknown as { account: { accessKey: string } }).account.accessKey, 'base64url'));
  for (let i = 0; i < 40; i++) await a.c.api.sendEnvelope(b.c.accountId, key, randomBytes(250_000));
  await a.c.sendText(b.c.accountId, 'the real message');
  const first = await b.c.api.fetchEnvelopes();
  expect(first.reduce((s, e) => s + e.data.length, 0)).toBeLessThanOrEqual(4 << 20);
  await b.c.sync(); // drains every batch and drops the junk
  expect((await b.c.messages(a.c.accountId)).at(-1)!.text).toBe('the real message');
  expect(await b.c.api.fetchEnvelopes()).toEqual([]);
});

it('names and references from other people cannot disguise files or redirect requests', async () => {
  const { server } = await relay();
  const { a, b } = await couple(server);
  const evil = '\u202egpj.exe\u0000';
  await a.c.sendFile(b.c.accountId, randomBytes(50), evil, 'application/octet-stream');
  await b.c.sync();
  expect((await b.c.messages(a.c.accountId)).at(-1)!.file!.name).toBe('gpj.exe');
  await expect(b.c.api.downloadBlob('../accounts/me')).rejects.toThrow('bad attachment reference');
  await expect(b.c.api.deleteBlob('../accounts/me', 'x')).rejects.toThrow('bad attachment reference');
});

it('a captured first message cannot be replayed after its session is forgotten', async () => {
  const { server, app } = await relay();
  const mk = async (name: string) => ObscuraClient.create({ kv: new MemoryKV(), server, name, passphrase: `${name}-passphrase-123`, kdf: KDF });
  const [a, b] = [await mk('alice'), await mk('bob')];
  app.db.exec('DELETE FROM one_time_prekeys; DELETE FROM pq_one_time_prekeys'); // all used up: only reusable keys are left
  await b.addContact(a.inviteLink('https://x'));
  const captured = (await a.api.fetchEnvelopes())[0].data;
  await a.sync();
  await (a as unknown as { store: { del(n: string): Promise<void> } }).store.del(`sessions:${b.accountId}`);
  const errors: string[] = [];
  a.on((e) => e.type === 'error' && errors.push(e.error));
  await b.api.sendEnvelope(a.accountId, new Uint8Array(Buffer.from((a as unknown as { account: { accessKey: string } }).account.accessKey, 'base64url')), captured);
  await a.sync();
  expect(errors.join()).toContain('replayed first message');
});
