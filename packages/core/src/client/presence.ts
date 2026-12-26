/**
 * Typing and online status: opt-in, mutual, and never stored by anyone.
 *
 * These signals do not use the Double Ratchet: they are sent only to connected
 * devices and dropped otherwise, and every dropped ratchet message would leave
 * a skipped key behind on the other side. Instead, each side that shares its
 * status sends each contact a random 32-byte "presence key" inside an ordinary
 * end-to-end encrypted message. Signals are then encrypted under the sender's
 * presence key, padded to one fixed size and sealed (sealed sender) like any
 * other envelope, under content type 0x03.
 *
 * A device sends signals only to contacts who also share theirs (it holds
 * their key), so older apps, which never send a key, never receive one.
 */
import { fromUtf8, utf8 } from '../bytes.js';
import { padMessage, unpadMessage } from '../padding.js';
import { openRandom, sealRandom } from '../primitives.js';

export const CONTENT_SIGNAL = 0x03;
export type Signal = 'typing' | 'idle' | 'online' | 'offline';
const SIGNALS: ReadonlySet<string> = new Set<Signal>(['typing', 'idle', 'online', 'offline']);

/** Every signal is padded to this size, so "typing" and "online" look the same on the wire. */
export const SIGNAL_BLOCK = 64;
/** A signal older than this (or from further in the future) is a replay or a broken clock: ignored. */
export const SIGNAL_MAX_SKEW_MS = 60_000;
/** "Typing…" disappears this long after the last typing signal. */
export const TYPING_TTL_MS = 7_000;
/** While the app is open and visible, "online" is repeated this often... */
export const HEARTBEAT_MS = 45_000;
/** ...and believed for this long. */
export const ONLINE_TTL_MS = 100_000;
/** While someone keeps typing, one signal at most this often; "idle" after this long without a key press. */
export const TYPING_REFRESH_MS = 3_000;
export const TYPING_IDLE_MS = 5_000;

const ad = (from: string, to: string) => utf8(`OBSCURA-SIGNAL-v1|${from}|${to}`);

export function encodeSignal(key: Uint8Array, from: string, to: string, s: Signal, ts = Date.now()): Uint8Array {
  const box = sealRandom(key, padMessage(utf8(JSON.stringify({ s, ts })), SIGNAL_BLOCK), ad(from, to));
  const out = new Uint8Array(1 + box.length);
  out[0] = CONTENT_SIGNAL;
  out.set(box, 1);
  return out;
}

/** Throws on anything that is not a fresh, authentic signal from `from` to `to`. */
export function decodeSignal(key: Uint8Array, from: string, to: string, content: Uint8Array, now = Date.now()): { s: Signal; ts: number } {
  if (content[0] !== CONTENT_SIGNAL || content.length > 1 + 24 + SIGNAL_BLOCK + 16) throw new Error('not a signal');
  const plain = unpadMessage(openRandom(key, content.subarray(1), ad(from, to)));
  const v = JSON.parse(fromUtf8(plain)) as { s?: unknown; ts?: unknown };
  if (typeof v.s !== 'string' || !SIGNALS.has(v.s)) throw new Error('unknown signal');
  if (typeof v.ts !== 'number' || !Number.isFinite(v.ts) || Math.abs(v.ts - now) > SIGNAL_MAX_SKEW_MS) throw new Error('stale signal');
  return { s: v.s as Signal, ts: v.ts };
}

export interface Presence {
  online: boolean;
  typing: boolean;
}

/** What we currently believe about each contact. In memory only: never written anywhere. */
export class PresenceTracker {
  private state = new Map<string, { last: number; onlineUntil: number; typingUntil: number }>();

  /** Applies a signal; returns false for a replay or a signal overtaken by a newer one. */
  apply(contactId: string, s: Signal, ts: number, now = Date.now()): boolean {
    const st = this.state.get(contactId) ?? { last: 0, onlineUntil: 0, typingUntil: 0 };
    if (ts <= st.last) return false;
    st.last = ts;
    if (s === 'online') st.onlineUntil = now + ONLINE_TTL_MS;
    else if (s === 'offline') {
      st.onlineUntil = 0;
      st.typingUntil = 0;
    } else if (s === 'typing') {
      st.typingUntil = now + TYPING_TTL_MS;
      st.onlineUntil = Math.max(st.onlineUntil, now + ONLINE_TTL_MS); // someone typing is evidently online
    } else st.typingUntil = 0;
    this.state.set(contactId, st);
    return true;
  }

  get(contactId: string, now = Date.now()): Presence {
    const st = this.state.get(contactId);
    return { online: !!st && st.onlineUntil > now, typing: !!st && st.typingUntil > now };
  }

  forget(contactId: string): void {
    this.state.delete(contactId);
  }

  clear(): void {
    this.state.clear();
  }
}
