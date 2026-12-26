# Obscura protocol specification (v1)

This document specifies every cryptographic construction in Obscura precisely
enough to re-implement or audit it. Code references point to
`packages/core/src`.

## 1. Primitives

| Purpose | Primitive | Library |
|---|---|---|
| Key agreement | X25519 (RFC 7748) | `@noble/curves` |
| Signatures | Ed25519, strict RFC 8032 verification (`zip215: false`) | `@noble/curves` |
| Post-quantum KEM | ML-KEM-768 (NIST FIPS 203) | `@noble/post-quantum` |
| AEAD | XChaCha20-Poly1305 | `@noble/ciphers` |
| KDF / MAC / hash | HKDF-SHA-256 (RFC 5869), HMAC-SHA-256, SHA-256, SHA-512 | `@noble/hashes` |
| Password hashing | Argon2id (RFC 9106), 64 MiB, t=3, p=1 | `hash-wasm` |
| Randomness | `crypto.getRandomValues` (WebCrypto CSPRNG) | platform |

No primitive is implemented in this repository. X25519 outputs that are all
zero (low-order peer points) are rejected.

## 2. Identity and account IDs (`keys.ts`)

Each account owns:

* `IK_sig`: Ed25519 key pair.
* `IK_dh`: X25519 key pair, bound to `IK_sig` by
  `dhSig = Sign(IK_sig, "OBSCURA-IDENTITY-DH-v1" || IK_dh.pub)`.

The **account ID** is `base32(SHA-256("OBSCURA-ACCOUNT-ID-v1" || IK_sig.pub)[0..20])`
(32 characters, 160 bits). Because the ID is a commitment to the identity key,
a client that obtained an ID out of band (invite link, QR code) rejects any key
bundle whose `IK_sig` does not hash to that ID. The server therefore cannot
substitute keys for a contact added by link.

## 3. Prekeys

| Key | Type | Signed | Lifetime |
|---|---|---|---|
| Signed prekey `SPK` | X25519 | `Sign(IK_sig, "OBSCURA-SIGNED-PREKEY-v1" \|\| u32(id) \|\| pub)` | rotated every 7 days, last 3 kept |
| One-time prekeys `OPK` | X25519 | no (as in Signal) | single use, 100 kept on server, refilled below 25 |
| PQ one-time prekeys `PQOPK` | ML-KEM-768 | `Sign(IK_sig, "OBSCURA-PQ-PREKEY-v1" \|\| 0x00 \|\| u32(id) \|\| pub)` | single use, 25 kept, refilled below 10 |
| PQ last-resort prekey `PQLR` | ML-KEM-768 | as above with flag `0x01` | rotated every 30 days, last 2 kept |

The server verifies every signature on upload and hands out one-time keys
exactly once (select-and-delete inside one SQLite transaction).

## 4. PQXDH session establishment (`pqxdh.ts`)

Follows Signal's PQXDH specification with `curve = X25519`, `hash = SHA-256`,
`pqkem = ML-KEM-768`.

Alice fetches Bob's bundle, verifies `dhSig`, the SPK signature and the PQPK
signature, and that `accountId(IK_sig_B) == the ID she was given`. Then:

```
EK_A ← X25519 keygen
DH1 = X25519(IK_dh_A, SPK_B)
DH2 = X25519(EK_A,    IK_dh_B)
DH3 = X25519(EK_A,    SPK_B)
DH4 = X25519(EK_A,    OPK_B)          (only if an OPK was provided)
(CT, SS) = ML-KEM-768.Encaps(PQPK_B)
SK = HKDF(salt = 0^32,
          ikm  = 0xFF^32 || DH1 || DH2 || DH3 [|| DH4] || SS,
          info = "OBSCURA_PQXDH_CURVE25519_SHA-256_ML-KEM-768_v1", L = 32)
AD = IK_sig_A || IK_dh_A || IK_sig_B || IK_dh_B
```

The prekey header sent with Alice's messages (until Bob replies) is:

```
u8 version=1 | IK_sig_A(32) | IK_dh_A(32) | dhSig_A(64) | EK_A(32)
| u32 spkId | u32 opkId (0xFFFFFFFF = none) | u32 pqpkId | CT(1088)
```

Bob recomputes `SK`, initialises his ratchet, and decrypts the first message.
**Only after that message authenticates** does he delete the OPK and PQOPK.
A tampered `CT`, `EK` or identity yields a different `SK` and the first AEAD
check fails.

## 5. Hybrid post-quantum Double Ratchet (`ratchet.ts`)

The Signal Double Ratchet with every DH ratchet step augmented by an ML-KEM-768
encapsulation:

```
KDF_RK(rk, dh, ss) = HKDF(salt = rk, ikm = dh || ss, info = I, L = 64) → (rk', ck)
    I = "OBSCURA_RATCHET_HYBRID_X25519_MLKEM768_v1"   when ss present
    I = "OBSCURA_RATCHET_CLASSIC_X25519_v1"           only for the initiator's first chain
KDF_CK(ck)        = (HMAC(ck, 0x02) → ck', HMAC(ck, 0x01) → mk)
Message keys      = HKDF(salt = 0^32, ikm = mk, info = "OBSCURA_MESSAGE_KEYS_v1", L = 56)
                    → key(32) || nonce(24)
```

Each party holds a ratchet X25519 pair `DHs` **and** a ratchet ML-KEM pair
`KEMs`. Headers carry both public keys and the KEM ciphertext that seeded the
sender's current chain:

```
u8 version=1 | DHs.pub(32) | KEMs.pub(1184) | u8 hasCt | [kemCt(1088)] | u32 PN | u32 N
```

On receiving a header with a new `DHs.pub`:

```
ss_r          = ML-KEM.Decaps(header.kemCt, KEMs.sk)          (required, see below)
rk, CKr       = KDF_RK(rk, X25519(DHs, DHr_new), ss_r)
DHs, KEMs     ← fresh key pairs
(ct, ss_s)    = ML-KEM.Encaps(header.kemPub)
rk, CKs       = KDF_RK(rk, X25519(DHs, DHr_new), ss_s)
sendCt        = ct          (repeated in every header of the new chain)
```

* Initialisation: Alice's first chain is derived classically from
  `X25519(DHs_A, SPK_B)` because `SK` already contains the PQXDH ML-KEM
  secret. Bob's state accepts exactly **one** classical step (that chain);
  every later step without a KEM ciphertext is rejected as a downgrade.
* Messages are encrypted with XChaCha20-Poly1305 under `key`/`nonce`, with
  associated data `AD || header`.
* Out-of-order delivery: up to 1000 skipped keys per gap and 2000 in total are
  stored (oldest evicted).
* Every state transition runs on a copy that is committed only if the AEAD tag
  verifies, so forged or corrupted messages cannot desynchronise a session.
* Used message keys and replaced ratchet secrets are zeroised (best effort in JS).

**Properties.** Per-message forward secrecy; post-compromise security after one
round trip; and because each healing step also depends on a fresh ML-KEM
secret, an adversary who records traffic and later gains a quantum computer
cannot recompute post-healing keys by breaking X25519 alone.

## 6. Sealed sender (`sealed.ts`)

```
e ← X25519 keygen;  base = e.pub || IK_dh_R
(chain, k1) = HKDF(salt = base, ikm = X25519(e, IK_dh_R), info = "OBSCURA_SEALED_SENDER_L1_v1", L = 64)
C1 = XChaCha20-Poly1305(k1, random nonce, IK_sig_S || IK_dh_S || dhSig_S, ad = base)
k2 = HKDF(salt = C1, ikm = chain || X25519(IK_dh_S, IK_dh_R), info = "OBSCURA_SEALED_SENDER_L2_v1", L = 32)
C2 = XChaCha20-Poly1305(k2, random nonce, content, ad = base || C1)
envelope = u8 1 | e.pub | len|C1 | len|C2
```

Layer 1 hides the sender; layer 2 authenticates the sender to the recipient
(only the holder of `IK_dh_S` can compute `k2`). `content` is
`0x01 | len|prekeyHeader | len|ratchetMessage` or `0x02 | len|ratchetMessage`
(or `0x03 | signal` for typing and online status, section 20).
The server receives only `recipientId`, the envelope, and the recipient's
access key.

## 7. Access control without identity (`server/src/app.ts`)

Each account has a random 128-bit **access key**; the server stores only
`SHA-256(accessKey)`. Delivering an envelope requires presenting the key
(header `x-obscura-access`), compared in constant time. Unknown recipients and
wrong keys get the identical `401`. The key travels in invite links (URL
fragment, never sent to servers) and inside E2EE profile messages. Blocking a
contact rotates the key and sends the new one only to remaining contacts.

## 8. Request authentication (`auth.ts`)

Authenticated endpoints carry
`x-obscura-auth: <accountId>.<unix-ms>.<nonce>.<sig>` with
`sig = Ed25519(IK_sig, "OBSCURA-AUTH-v1\n" METHOD "\n" PATH "\n" ts "\n" nonce "\n" hex(SHA-256(body)))`.
The server enforces ±120 s clock skew and a nonce replay cache. Registration is
signed with the key being registered (proof of possession). WebSocket login
signs a 32-byte server challenge (`"OBSCURA-WS-v1\n" || challenge`).

## 9. Attachments (`attachment.ts`)

```
key ← random 32 bytes;  prefix ← random 16 bytes
header = "OBSA" | u8 1 | u32 chunkSize(65536) | prefix
plaintext = file || zero padding up to Padmé(len(file))
chunk_i   = XChaCha20-Poly1305(key, prefix || u32(i) || u8(last) || 000, chunk, ad = header)
blob      = header || chunk_0 || ... || chunk_n
```

STREAM-style nonces prevent chunk reordering, duplication and truncation. The
message carries `{blobId, deleteToken, key, SHA-256(blob), size, name, mime}`
inside the ratchet; the recipient checks the digest, decrypts, then deletes
the blob from the server with the delete token. Unclaimed blobs expire after
14 days.

## 10. Length hiding (`padding.ts`)

Message plaintexts use ISO/IEC 7816-4 padding to a multiple of 256 bytes.
Attachments use Padmé (≤ 12% overhead, leaks O(log log n) bits of size).

## 11. Local storage (`vault.ts`)

```
masterKey ← random 32 bytes
KEK       = Argon2id(passphrase NFKC, salt(16), m = 64 MiB, t = 3, p = 1)
wrapped   = XChaCha20-Poly1305(KEK, masterKey, ad = "OBSCURA-VAULT-v1|params")
recordKey = HKDF(masterKey, "OBSCURA_STORE_RECORDS_v1");  nameKey = HKDF(masterKey, "OBSCURA_STORE_NAMES_v1")
slot(name)   = "r:" || hex(HMAC(nameKey, name))
record value = XChaCha20-Poly1305(recordKey, value, ad = "OBSCURA-RECORD|" || slot)
```

Record names are hashed (storage layout reveals nothing), and binding the slot
into the AD prevents swapping ciphertexts between records.

## 12. Safety numbers (`safety.ts`)

Per party: `h = SHA-512(0x0001 || IK_sig || IK_dh || accountId)`, then 5200
iterations of `h = SHA-512(h || IK_sig || IK_dh)`; the first 30 bytes become six
5-digit groups (each 40-bit chunk mod 100000). The two 30-digit strings are
sorted and concatenated into the 60-digit safety number shown on both devices.

## 13. Session conflicts

If both users initiate at the same time, each keeps up to five sessions per
contact. Incoming ratchet messages are tried against each (no state mutation on
failure); the session that decrypts is promoted, so both sides converge.

## 14. Replies, reactions and deletion (`client.ts`)

These are ordinary ratchet messages inside the sealed, padded envelope, so the
server cannot tell them from text. Clients ignore payload types they do not know.

* **Reply**: a message carries `re`, the ID of the message it answers. The quoted
  text is never sent: each side looks it up locally. A quote therefore cannot be
  forged, and cannot outlive a deleted or disappearing original.
* **Reaction**: `{t: "react", id, e, ts}` with one emoji, or `null` to take it back.
  Envelopes may arrive out of order, so a lower `ts` never replaces a higher one.
* **Delete for everyone**: `{t: "delete", id}`. It is applied only to messages
  received *from the sender of the deletion* in that conversation, so nobody can
  delete what you wrote. Text, media, reactions and envelope details are erased and
  a placeholder stays. If it arrives before its message, the ID is remembered (the
  last 500 per contact) and the message is reduced to a placeholder on arrival.
  It is a request to the other client, not a guarantee.

## 15. Voice messages

A voice message is an ordinary attachment (section 9) with two extra fields inside
the encrypted message: its length in seconds (capped at 300) and 32 loudness bars
from 0 to 15. The server sees only one more padded blob. The receiver cleans both
fields and ignores them on anything that is not audio. The microphone is open only
while the recorder is on screen, and an unsent recording never touches storage.

## 16. One running copy per account

The ratchet must never encrypt two messages from the same state, so two tabs must
not run one account at once. Unlocking writes a random owner token next to the
vault; every operation that advances ratchet or prekey state first checks, under
the engine's lock, that the token is still its own. The newest unlock wins and
waits 250 ms before touching session state; older copies lock themselves.

Closing the store is final: any work still running when the app locks fails
instead of writing with wiped keys.

## 17. Search

Search runs in the browser over the decrypted messages of the unlocked vault. No
index is stored, so nothing new is written to disk, and no request is made, so the
server cannot tell that a search happened. Each search re-reads the encrypted
store, which keeps deleted and expired messages out of results by construction.

## 18. Installed app and offline shell

The web app ships a manifest and a service worker (`web/sw/sw.ts`, served as
`/sw.js`, scope `/`). The worker exists so the app opens without a network; it
is not a data store.

* **Allowlist.** At build time the list of the app's own files (scripts, styles,
  fonts, icons, manifest, and `/`) is written into the worker, and the cache name
  is `obscura-shell-` followed by a hash of that list. Only those exact paths, and
  page loads, are answered from the cache (`web/src/sw-policy.ts`).
* **Never cached.** Any path under `/v1/` (checked before and after percent
  decoding), other origins, non-GET requests, URLs with a query string, partial,
  opaque or `no-store` answers. The worker does not intercept these at all.
  Decrypted media lives in `blob:` URLs, which service workers never see, so
  nothing decrypted can reach the cache.
* **Page loads** go to the network first, so a new version is picked up at once.
  If the network fails or takes more than 4 seconds (a sleeping server), the
  cached `/` is served, with the headers it was stored with, including the CSP.
* **Updates.** A new build has a new list, hence a new worker and cache name. It
  installs, takes over, and deletes older `obscura-shell-*` caches.
* **Trusted Types.** The CSP keeps `require-trusted-types-for 'script'` and
  allows exactly one policy, `obscura-sw`, whose `createScriptURL` accepts only
  `/sw.js` and throws for anything else.
* **Install prompt.** The browser's own prompt is deferred and offered once in
  the chat list; turning it down is remembered in `localStorage` (no secret).

## 19. Notifications (Web Push without content)

Off by default, per device. Turning them on:

1. The client fetches the server's VAPID public key, `GET /v1/push/key` →
   `{publicKey}` (an uncompressed P-256 point, base64url). The server generates
   the key pair once and keeps it in `DATA_DIR/vapid.json` (mode 0600).
2. It subscribes with `PushManager.subscribe({userVisibleOnly: true,
   applicationServerKey})` and sends **only the endpoint URL** in a signed
   request: `PUT /v1/push {endpoint}`. `DELETE /v1/push` turns it off. The
   subscription's encryption keys (`p256dh`, `auth`) are never sent, because the
   server never sends a payload.
3. On every connection the client checks that the server still has the
   subscription and that the key matches (a reset server has a new key), and
   subscribes again if not.

**Endpoint check.** The server will make requests to the endpoint, so it must be
`https:` on the default port, with no credentials or fragment, at most 1024
characters, on one of `fcm.googleapis.com`, `updates.push.services.mozilla.com`,
`*.push.apple.com` or `*.notify.windows.com`. Redirects are not followed.

**Waking a device.** When a sealed envelope is queued for an account that has
an endpoint and **no open WebSocket**, the server sends:

```
POST <endpoint>
Authorization: vapid t=<JWT>, k=<publicKey>
TTL: 86400
Urgency: high
(empty body)
```

The JWT is ES256 over `{"typ":"JWT","alg":"ES256"}` and
`{aud: origin(endpoint), exp: now + 12 h, sub: PUSH_CONTACT}` (RFC 8292). At most
one push per account per 30 seconds. A `404` or `410` answer deletes the
subscription.

**What the notification says.** The service worker shows the title "Obscura"
and the text "New message", with one fixed tag so several pushes stay one
notification. It ignores any payload, holds no keys, and cannot open the vault,
so it could not name the sender even if it wanted to.

**Metadata.** The server learns one more thing per account: the push endpoint
(it appears in "What the server knows"). The push service learns that this device
received something from this server, and when. Receipts, reactions and profile
updates are envelopes too, so they can also cause a "New message" notification.

## 20. Typing and online status

Opt-in (off by default) and mutual. Signals do **not** go through the Double
Ratchet: they are delivered only to connected devices and dropped otherwise, and
each dropped ratchet message would leave a skipped message key on the other side.

**Presence keys.** Turning sharing on gives every contact a fresh random 32-byte
key `PK_out` in an ordinary end-to-end encrypted message
`{t: "presence", k: base64url(PK_out)}`. Turning it off sends `{t: "presence",
k: null}`. The receiver stores it as `PK_in` for that contact, inside the vault.
A contact added later gets a key on the next heartbeat. Blocking deletes both
keys. Older apps ignore the unknown payload type.

**Who gets signals.** A device sends signals to a contact only if it shares its
own status **and** holds that contact's `PK_in`, which means the contact shares
too and runs an app that understands signals. Older apps never send a key, so
they never receive a signal. A device that does not share ignores all signals.

**Signal format.**

```
plain   = Pad_64(JSON {s: "typing" | "idle" | "online" | "offline", ts: unix-ms})
content = 0x03 || XChaCha20-Poly1305(PK_out, random nonce, plain,
                                     ad = "OBSCURA-SIGNAL-v1|" || senderId || "|" || recipientId)
envelope = SealedSender(content)                 (section 6)
PUT /v1/signals/{recipientId}   x-obscura-access: <recipient's access key>
```

All four kinds have the same size. The receiver checks the sealed sender
against the contact's identity and decrypts with `PK_in`. The associated data
binds the direction, so a signal cannot be reflected back or forwarded to
another contact. It rejects timestamps more than 60 s away from its own clock,
and any signal not newer than the last one from that contact (replays,
reordering).

**Timing.** While the app is unlocked, connected and visible: `online` on
connect and every 45 s, believed for 100 s. When a contact comes online, the
device answers once with its own `online`, in case that contact's first signal
overtook its key. `typing` at most every 3 s while keys are pressed, believed
for 7 s. `idle` after 5 s without a key press, on send or on clearing the box.
`offline` when hidden, locked or switched off. State is kept in memory only.

**Server.** `PUT /v1/signals/:id` takes the same access key as messages, at most
1 KiB, and forwards `{type: "signal", data}` to the recipient's open WebSockets.
It never stores, queues or pushes a signal. It answers `202` whether or not
anyone was connected, so the answer does not reveal online status. Rate
limits: 600 per minute per IP, 1200 per minute per recipient.

**Metadata.** While two people share, the server can see that small envelopes go
to a recipient at typing and heartbeat rhythm. That reveals activity, not who
sent them or what they say. This is why it is off by default.
