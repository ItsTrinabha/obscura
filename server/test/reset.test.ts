/** The relay loses all its data; existing clients must recover on their own. */
import { expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { KdfParams, MemoryKV, ObscuraClient } from '@obscura/core';

const KDF: KdfParams = { alg: 'argon2id', memoryKiB: 1024, iterations: 1, parallelism: 1 };

async function start(port = 0) {
  const dataDir = mkdtempSync(join(tmpdir(), 'obscura-reset-'));
  const app = await buildApp({ dataDir, maxBlobBytes: 1 << 20, envelopeTtlHours: 720, blobTtlHours: 336, trustProxy: false, hsts: false, logLevel: 'silent', registrationsPerIpHour: 1000 });
  await app.listen({ port, host: '127.0.0.1' });
  return { port: (app.server.address() as { port: number }).port, stop: async () => { await app.close(); rmSync(dataDir, { recursive: true, force: true }); } };
}
const until = async (f: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await f().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
};

it.each([false, true])('recovers accounts and chats after the server is wiped (tab left open: %s)', async (open) => {
  const first = await start();
  const server = `http://127.0.0.1:${first.port}`;
  const mk = (name: string) => ObscuraClient.create({ kv: new MemoryKV(), server, name, passphrase: `${name}-passphrase-123`, kdf: KDF });
  const a = await mk('alice');
  const b = await mk('bob');
  const invite = a.inviteLink('https://chat.example');
  await b.addContact(invite);
  await a.sync();
  if (open) for (const u of [a, b]) {
    const online = new Promise<void>((r) => u.on((e) => { if (e.type === 'connection' && e.state === 'online') r(); }));
    await u.connect();
    await online;
  }
  await first.stop();

  const second = await start(first.port);
  if (!open) for (const u of [a, b]) await until(async () => { await u.connect({ realtime: false }); return true; }); // retry: Node may reuse a dead keep-alive socket
  await until(async () => { await a.api.keyCounts(); await b.api.keyCounts(); return true; });

  await a.sendText(b.accountId, 'still here');
  await b.sync();
  await until(async () => (await b.messages(a.accountId)).some((m) => JSON.stringify(m).includes('still here')));
  const c = await mk('carol');
  await c.addContact(invite); // old invite links still work
  a.lock(); b.lock(); c.lock();
  await second.stop();
}, 30_000);

it('does not bring a deleted account back', async () => {
  const s = await start();
  const server = `http://127.0.0.1:${s.port}`;
  const kv = new MemoryKV();
  const a = await ObscuraClient.create({ kv, server, name: 'alice', passphrase: 'alice-passphrase-123', kdf: KDF });
  const otherTab = await ObscuraClient.unlock({ kv, passphrase: 'alice-passphrase-123' });
  await a.connect();
  await otherTab.connect();
  await a.destroyEverything();
  await new Promise((r) => setTimeout(r, 2500));
  await expect(otherTab.api.keyCounts()).rejects.toThrow('unknown account');
  otherTab.lock();
  await s.stop();
}, 30_000);
