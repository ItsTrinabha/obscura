import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { fold, KdfParams, MemoryKV, ObscuraClient, randomBytes } from '@obscura/core';

const KDF: KdfParams = { alg: 'argon2id', memoryKiB: 1024, iterations: 1, parallelism: 1 };
const dataDir = mkdtempSync(join(tmpdir(), 'obscura-search-'));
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

it('finds messages across chats, newest first, ignoring case and accents, without asking the server', async () => {
  const mk = (name: string) => ObscuraClient.create({ kv: new MemoryKV(), server, name, passphrase: `${name}-passphrase-123`, kdf: KDF });
  const [a, b, c] = [await mk('alice'), await mk('bob'), await mk('carol')];
  for (const x of [b, c]) await x.addContact(a.inviteLink('https://x'));
  await a.sync();
  await b.sendText(a.accountId, 'Meet at the CAFÉ at 5');
  await c.sendText(a.accountId, 'Which cafe?');
  await c.sendFile(a.accountId, randomBytes(40), 'cafe-menu.pdf', 'application/pdf');
  const gone = await b.sendText(a.accountId, 'secret cafe plan');
  await a.sync();
  await b.deleteForEveryone(a.accountId, gone.id);
  await a.sync();
  const before = (app.db.prepare('SELECT COUNT(*) AS n FROM envelopes').get() as { n: number }).n;
  const hits = await a.search('  Cafe  ');
  expect(hits.map((h) => h.message.text ?? h.message.file?.name)).toEqual(['cafe-menu.pdf', 'Which cafe?', 'Meet at the CAFÉ at 5']);
  expect((app.db.prepare('SELECT COUNT(*) AS n FROM envelopes').get() as { n: number }).n).toBe(before);
  expect(await a.search('cafe 5')).toHaveLength(1);
  expect(await a.search('cafe', { contactId: c.accountId })).toHaveLength(2);
  expect(await a.search('   ')).toEqual([]);
  expect(await a.search('secret')).toEqual([]);
});

it('keeps one character per character so matches can be highlighted', () => {
  for (const s of ['Café', 'İstanbul', 'ﬁne', 'naïve 👍🏽']) expect([...fold(s)]).toHaveLength([...s].length);
  expect(fold('CAFÉ Ñ')).toBe('cafe n');
});
