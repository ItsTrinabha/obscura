/** Notifications: an empty Web Push when something arrives, and nothing else. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { validEndpoint } from '../src/push.js';
import { AUTH_HEADER, KdfParams, MemoryKV, ObscuraClient, signRequest, utf8 } from '@obscura/core';

const KDF: KdfParams = { alg: 'argon2id', memoryKiB: 1024, iterations: 1, parallelism: 1 };
const dataDir = mkdtempSync(join(tmpdir(), 'obscura-push-'));
const sent: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
let answer = 201;
let app: Awaited<ReturnType<typeof buildApp>>;
let server: string;
const FCM = 'https://fcm.googleapis.com/fcm/send/dGVzdC1zdWJzY3JpcHRpb24:APA91bH';

const config = () => ({
  dataDir,
  maxBlobBytes: 1 << 20,
  envelopeTtlHours: 720,
  blobTtlHours: 336,
  trustProxy: false,
  hsts: false,
  logLevel: 'silent',
  registrationsPerIpHour: 1000,
  pushContact: 'mailto:ops@chat.example',
  pushTransport: async (url: string, init: { headers: Record<string, string>; body: Uint8Array }) => {
    sent.push({ url, headers: init.headers, body: init.body });
    return { status: answer };
  },
});

beforeAll(async () => {
  app = await buildApp(config());
  await app.listen({ port: 0, host: '127.0.0.1' });
  server = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const tick = () => new Promise((r) => setTimeout(r, 20));
const secret = (c: ObscuraClient) => (c as unknown as { identity: { sig: { secretKey: Uint8Array } } }).identity.sig.secretKey;

async function couple() {
  const mk = async (name: string) => ObscuraClient.create({ kv: new MemoryKV(), server, name, passphrase: `${name}-passphrase-123`, kdf: KDF });
  const a = await mk('alice');
  const b = await mk('bob');
  await b.addContact(a.inviteLink('https://chat.example'));
  await a.sync();
  return { a, b };
}

describe('push endpoints', () => {
  it('only the browser push services are accepted', () => {
    for (const ok of [FCM, 'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABk', 'https://web.push.apple.com/QGuQyavXutnMH', 'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAB'])
      expect(validEndpoint(ok)).toBeTruthy();
  });

  it('refuses anything that could point the server elsewhere (attacks)', () => {
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/abcdefgh', // not TLS
      'https://127.0.0.1/fcm/send/abcdefghijk',
      'https://localhost/fcm/send/abcdefghijklmn',
      'https://169.254.169.254/latest/meta-data/',
      'https://fcm.googleapis.com.evil.example/fcm/send/x',
      'https://evilfcm.googleapis.com/fcm/send/abcdefg',
      'https://fcm.googleapis.com:8443/fcm/send/abcdefg',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com/fcm/send/abc#frag-x',
      'https://evil.example/?x=.push.apple.com/abcdef',
      'https://notpush.apple.com.evil.example/abcdefgh',
      'https://fcm.googleapis.com/' + 'a'.repeat(1100),
      'javascript:alert(1)//fcm.googleapis.com',
      'https://fcm.googleapis.com\\@evil.example/abcd',
      42,
      null,
    ])
      expect(validEndpoint(bad), String(bad).slice(0, 60)).toBeNull();
  });

  it('subscribing needs a signed request and a valid endpoint', async () => {
    const { a } = await couple();
    const put = (body: unknown, sign = true) => {
      const raw = utf8(JSON.stringify(body));
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (sign) headers[AUTH_HEADER] = signRequest(a.accountId, secret(a), 'PUT', '/v1/push', raw);
      return fetch(`${server}/v1/push`, { method: 'PUT', headers, body: raw });
    };
    expect((await put({ endpoint: FCM }, false)).status).toBe(401);
    expect((await put({ endpoint: 'https://127.0.0.1/fcm/send/abcdefghijk' })).status).toBe(400);
    expect((await put({ endpoint: ['x'] })).status).toBe(400);
    expect((await put({ endpoint: FCM })).status).toBe(200);
    expect((await a.serverView()).pushEndpoint).toBe(FCM);
    await a.api.deletePush();
    expect((await a.serverView()).pushEndpoint).toBeNull();
  });
});

describe('waking a device', () => {
  it('sends an empty, VAPID-signed push when a message waits, and says nothing about it', async () => {
    const { a, b } = await couple();
    await a.api.setPush(FCM);
    sent.length = 0;
    await b.sendText(a.accountId, 'Meet at the north gate at six');
    await tick();
    expect(sent).toHaveLength(1);
    const p = sent[0];
    expect(p.url).toBe(FCM);
    expect(p.body.length).toBe(0); // no payload at all: no sender, no text, no size
    expect(JSON.stringify(p.headers)).not.toMatch(/bob|alice|north gate/i);
    expect(JSON.stringify(p.headers)).not.toContain(b.accountId);
    expect(p.headers.ttl).toBe('86400');

    // RFC 8292: a JWT for the push service's origin, signed with the key the browser subscribed with.
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(p.headers.authorization)!;
    expect(m).toBeTruthy();
    const claims = JSON.parse(Buffer.from(m[2], 'base64url').toString());
    expect(claims).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'mailto:ops@chat.example' });
    expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
    expect(m[4]).toBe(await a.api.pushKey());
    const point = Buffer.from(m[4], 'base64url');
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'))).toBe(true);
  });

  it('a burst of messages is one notification, and nobody without notifications gets one', async () => {
    const { a, b } = await couple();
    await a.api.setPush(FCM);
    sent.length = 0;
    for (let i = 0; i < 5; i++) await b.sendText(a.accountId, `message ${i}`);
    await a.sendText(b.accountId, 'b has notifications off');
    await tick();
    expect(sent).toHaveLength(1);
  });

  it('no push while the app is connected', async () => {
    const { a, b } = await couple();
    await a.api.setPush(FCM);
    await a.connect({ realtime: true });
    await new Promise<void>((resolve) => {
      if (a.online) return resolve();
      const off = a.on((e) => e.type === 'connection' && e.state === 'online' && (off(), resolve()));
    });
    sent.length = 0;
    await b.sendText(a.accountId, 'you are online');
    await tick();
    expect(sent).toHaveLength(0);
    a.lock();
  });

  it('forgets a subscription the push service says is gone', async () => {
    const { a, b } = await couple();
    await a.api.setPush(FCM);
    answer = 410;
    await b.sendText(a.accountId, 'hello?');
    await tick();
    answer = 201;
    expect((await a.serverView()).pushEndpoint).toBeNull();
  });

  it('keeps one key pair per server, private to the server process', async () => {
    const key = await (await fetch(`${server}/v1/push/key`)).json();
    expect(Buffer.from(key.publicKey, 'base64url')).toHaveLength(65);
    expect(statSync(join(dataDir, 'vapid.json')).mode & 0o077).toBe(0);
    const again = await buildApp(config());
    expect((await again.inject({ url: '/v1/push/key' })).json().publicKey).toBe(key.publicKey);
    await again.close();
  });

  it('deleting the account deletes the subscription', async () => {
    const { a } = await couple();
    await a.api.setPush(FCM);
    const id = a.accountId;
    await a.destroyEverything();
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE account_id = ?').get(id)).toEqual({ n: 0 });
  });
});
