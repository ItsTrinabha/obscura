import { describe, expect, it } from 'vitest';
import { CONTENT_SIGNAL, decodeSignal, encodeSignal, ONLINE_TTL_MS, PresenceTracker, randomBytes, TYPING_TTL_MS } from '../src/index.js';

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

describe('typing and online signals', () => {
  it('round-trip, and every kind has the same size', () => {
    const key = randomBytes(32);
    const sizes = new Set<number>();
    for (const s of ['typing', 'idle', 'online', 'offline'] as const) {
      const c = encodeSignal(key, A, B, s);
      expect(c[0]).toBe(CONTENT_SIGNAL);
      sizes.add(c.length);
      expect(decodeSignal(key, A, B, c).s).toBe(s);
    }
    expect(sizes.size).toBe(1);
  });

  it('reject the wrong key, a swapped sender or recipient, tampering and junk (attacks)', () => {
    const key = randomBytes(32);
    const c = encodeSignal(key, A, B, 'typing');
    expect(() => decodeSignal(randomBytes(32), A, B, c)).toThrow();
    expect(() => decodeSignal(key, B, A, c)).toThrow(); // cannot be reflected back or passed off as someone else's
    expect(() => decodeSignal(key, A, 'c'.repeat(32), c)).toThrow(); // cannot be forwarded to another contact
    const flipped = c.slice();
    flipped[40] ^= 1;
    expect(() => decodeSignal(key, A, B, flipped)).toThrow();
    expect(() => decodeSignal(key, A, B, Uint8Array.of(CONTENT_SIGNAL))).toThrow();
    expect(() => decodeSignal(key, A, B, Uint8Array.of(0x02, ...c.subarray(1)))).toThrow();
    expect(() => decodeSignal(key, A, B, new Uint8Array(4096).fill(CONTENT_SIGNAL, 0, 1))).toThrow();
  });

  it('reject stale, future-dated and unknown signals', () => {
    const key = randomBytes(32);
    const now = Date.now();
    expect(() => decodeSignal(key, A, B, encodeSignal(key, A, B, 'online', now - 61_000), now)).toThrow(/stale/);
    expect(() => decodeSignal(key, A, B, encodeSignal(key, A, B, 'online', now + 61_000), now)).toThrow(/stale/);
    expect(() => decodeSignal(key, A, B, encodeSignal(key, A, B, 'admin' as never), now)).toThrow(/unknown/);
  });

  it('ignore replays and signals overtaken by newer ones', () => {
    const t = new PresenceTracker();
    const now = 1_000_000;
    expect(t.apply(A, 'typing', now, now)).toBe(true);
    expect(t.get(A, now)).toEqual({ online: true, typing: true });
    expect(t.apply(A, 'idle', now + 1, now + 1)).toBe(true);
    expect(t.apply(A, 'typing', now, now + 2)).toBe(false); // the old "typing" again
    expect(t.get(A, now + 2).typing).toBe(false);
  });

  it('expire by themselves', () => {
    const t = new PresenceTracker();
    t.apply(A, 'typing', 1, 0);
    expect(t.get(A, TYPING_TTL_MS - 1).typing).toBe(true);
    expect(t.get(A, TYPING_TTL_MS + 1).typing).toBe(false);
    expect(t.get(A, ONLINE_TTL_MS + 1).online).toBe(false);
    t.apply(A, 'online', 2, 0);
    t.apply(A, 'offline', 3, 0);
    expect(t.get(A, 1)).toEqual({ online: false, typing: false });
    expect(t.get(B, 1)).toEqual({ online: false, typing: false });
  });
});
