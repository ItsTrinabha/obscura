/**
 * Web Push that carries nothing.
 *
 * When a sealed envelope arrives for an account that has turned notifications on
 * and has no open connection, the server asks the browser's push service to wake
 * the device. The push has an empty body: the device shows "New message" and
 * nothing else. The server still never learns who sent what, and the push
 * service learns only that this device received something, and when.
 *
 * Only VAPID (RFC 8292) is needed for a push without a payload, so no third-party
 * library is involved: the JWT is signed with node:crypto (ES256).
 */
import { createPrivateKey, generateKeyPairSync, sign, type JsonWebKey, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The push services of Chrome/Edge/Android, Firefox, Safari and Windows. Nothing else is ever contacted. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export const MAX_ENDPOINT = 1024;

/**
 * The server will make requests to this URL, so it must not be able to point anywhere
 * else (an internal address, another port, a look-alike domain).
 */
export function validEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_ENDPOINT || value.length < 20) return null;
  if (/[\s\\]/.test(value)) return null;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return null;
  if (!PUSH_HOSTS.some((re) => re.test(u.hostname))) return null;
  return u.href;
}

const b64u = (b: Buffer | Uint8Array | string) => Buffer.from(b).toString('base64url');

export interface Vapid {
  /** Uncompressed P-256 point, base64url: the browser's applicationServerKey. */
  publicKey: string;
  privateKey: KeyObject;
}

/** One key pair per server, kept next to the database. A new server means clients subscribe again. */
export function loadVapid(dataDir: string): Vapid {
  const file = join(dataDir, 'vapid.json');
  let jwk: JsonWebKey;
  if (existsSync(file)) jwk = JSON.parse(readFileSync(file, 'utf8')) as JsonWebKey;
  else {
    jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
    writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const privateKey = createPrivateKey({ key: jwk, format: 'jwk' });
  const publicKey = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]));
  return { publicKey, privateKey };
}

/** The Authorization header for one push service (RFC 8292). */
export function vapidAuth(vapid: Vapid, endpoint: string, contact: string, now = Date.now()): string {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact }));
  const sig = sign('sha256', Buffer.from(`${header}.${claims}`), { key: vapid.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

export type PushTransport = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: Uint8Array }) => Promise<{ status: number }>;

export const fetchTransport: PushTransport = async (url, init) => {
  // No redirects: a push service never needs them, and following one could reach an internal address.
  const res = await fetch(url, { ...init, body: init.body, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  await res.body?.cancel();
  return { status: res.status };
};

/** At most one wake-up per account in this window: a burst of messages is one notification. */
export const PUSH_COOLDOWN_MS = 30_000;
