# Obscura

**A self-hosted, end-to-end encrypted messenger with post-quantum key agreement, a hybrid post-quantum Double Ratchet, and sealed sender.** Send texts, photos, videos and files that only the people in the conversation can read: not the server, not the network, and not a future quantum computer replaying today's traffic.

**[Try the live demo](https://obscura-hmzs.onrender.com)** (free hosting: the first load can take up to a minute while the server wakes up)

![Chat](docs/screenshots/chat.png)

| | |
|---|---|
| **Key agreement** | PQXDH: 4× X25519 + **ML-KEM-768** (NIST FIPS 203). An attacker must break both. |
| **Ratchet** | Double Ratchet where **every turn** also runs a fresh ML-KEM-768 encapsulation: forward secrecy, post-compromise security, and quantum-resistant healing. |
| **Metadata** | **Sealed sender**: the server knows who a message is *for*, never who it is *from*. No phone, email, or password. No IP logging. |
| **Media** | Photos, videos and files up to 100 MB, encrypted in the browser with a fresh key per file (chunked XChaCha20-Poly1305 STREAM), size-padded, deleted from the server after download. |
| **Reachability** | Invite-only: delivering a message requires your secret access key. Blocking someone revokes it. |
| **Key authenticity** | Your ID *is* the hash of your identity key, so invite links pin keys and the server cannot swap them. 60-digit safety numbers + QR for in-person verification. |
| **At rest** | Everything on the device (keys, sessions, messages, media) is encrypted under an **Argon2id**-derived key (64 MiB). Auto-lock after 10 minutes. Only one tab can run an account at a time. |
| **Install as an app** | Installable on phones and computers, with an offline app shell. The service worker caches only the app's own files: never API responses, encrypted envelopes or blobs, and never anything decrypted. |
| **Notifications** | Off by default. When on, the server sends an **empty** Web Push and the phone shows only "New message": never who, never what. |
| **Typing and online** | Opt-in and mutual: you see others' status only if you share yours. Sent encrypted and sealed, only to devices connected at that moment, and never stored by the server. |
| **Primitives** | Only audited libraries (`@noble/*`). No hand-rolled crypto. `npm audit`: 0 vulnerabilities. |

---

## Quick start

**One command (Docker):**

```bash
docker compose up -d
# open http://localhost:8080
```

**On the public internet with automatic HTTPS** (point your domain's DNS at the server first):

```bash
DOMAIN=chat.example.com TRUST_PROXY=1 HSTS=1 docker compose --profile https up -d
# open https://chat.example.com
```

**Without Docker** (Node.js ≥ 22.13):

```bash
npm ci
npm run build
npm start            # serves the web app and the relay on http://localhost:8080
```

Then:

1. Open the app, pick a display name and a passphrase. Your keys are generated in your browser.
2. Click **Invite** and send the link or QR code to a friend. They open it, create an account, and an encrypted session starts automatically.
3. Chat, reply, react, search all chats on the device, record voice messages, attach photos/videos/files (or drag and drop), set disappearing messages, delete for everyone.
4. Click **Verify safety number** and compare the 60 digits in person to rule out any interception.
5. Optional: choose **Install** (or **Display → App**) to add Obscura to your home screen or dock. On iPhone and iPad, use **Share → Add to Home Screen**. The installed app starts even without a network and opens on the lock screen.
6. Optional: **Display → Typing and online**. Once you and a contact both turn it on, each of you sees when the other is online or typing.
7. Optional: **Display → Notifications → Notify me**. A notification says only "New message". On iPhone and iPad, install the app first.

> For real use, serve it over HTTPS (the `https` profile does this). A web app's code comes from its server, so TLS is what stops a network attacker from tampering with it. See [Threat model](#threat-model).

### Running on Windows

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and make sure it is running (whale icon in the tray). Then, in PowerShell inside the `obscura` folder:

```powershell
docker compose up -d
# open http://localhost:8080
```

**"ports are not available ... 8080"**: another program already uses port 8080. Pick a different port:

```powershell
$env:OBSCURA_PORT=8090
docker compose up -d
# open http://localhost:8090
```

**"error during connect ... docker_engine"**: Docker Desktop is not started yet. Open it, wait until it says *Engine running*, and retry.

To stop it: `docker compose down`. Your server data is kept in a Docker volume and survives restarts.

### Chat with a friend over the internet from your own PC (free, no domain needed)

A Cloudflare quick tunnel gives your local server a temporary public `https://` link:

```powershell
winget install --id Cloudflare.cloudflared     # once; then open a NEW PowerShell window
cloudflared tunnel --url http://localhost:8090  # use your port
```

It prints a link like `https://something-random.trycloudflare.com`. Open that link yourself, create your account, click **Invite**, and send the invite to your friend.

Things to know:

* Keep the PowerShell window and Docker running. If you close them, the link stops working.
* Every restart of `cloudflared` gives a **new** link. The browser keeps your account per website address, so a new link means a fresh, empty account. For a link that stays the same, use a [named Cloudflare tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) with your own domain, or host it on a server (below).
* Everyone behind the tunnel appears to come from one IP address, so the per-IP limits (20 sign-ups/hour, 240 messages/minute) are shared by everyone using the link.
* Cloudflare carries only encrypted traffic: messages are end-to-end encrypted before they leave the browser.

### Choosing a passphrase

The passphrase is something **you make up**, not your email or any other password. It encrypts the keys and chats stored in your browser and never leaves your device.

* Use 4 or 5 random words plus a number or symbol, e.g. `purple-tiger-river-candle-42` (don't copy this one). Minimum 10 characters; aim for **Strong** or **Excellent** on the meter.
* **Write it down somewhere safe.** There is no reset. If you forget it, the chats on that device are gone for good, and no one (including the server) can recover them.
* You need it when you come back, and after the app auto-locks (10 minutes idle). Your friend makes up their own; never share yours.

### Where to host it permanently

| Option | Cost | Notes |
|---|---|---|
| Your PC + Cloudflare tunnel | Free | Works only while your PC is on; link changes on restart |
| Same Wi-Fi (LAN) | Free | Friends open `http://<your-PC-IP>:8090`; no internet exposure |
| Oracle Cloud Always Free VM | Free | Run the `https` profile with your own domain |
| Render / Railway / Fly.io | Free tier sleeps; ~$5-7/month for always-on with a disk | Use persistent storage for `DATA_DIR`; see [Deploy on Render](#deploy-on-render) for what happens without it |
| Vercel / Netlify | Not suitable | No long-lived WebSockets, no persistent disk, small upload limit |

### Deploy on Render

The [live demo](https://obscura-hmzs.onrender.com) runs this way, with no PC, tunnel or domain needed:

1. Fork this repo. In Render, create a **Web Service** from your fork. It uses the included `Dockerfile`.
2. Set the health check path to `/v1/health`.
3. Set these environment variables: `TRUST_PROXY=1`, `CLIENT_IP_HEADER=cf-connecting-ip`, `HSTS=1`, `MAX_BLOB_MB=50` (the free plan has little memory, and uploads are held in memory).

The free plan has no persistent disk, so the server's data is erased whenever it sleeps or redeploys. Clients recover on their own: when the app reconnects, it registers the same identity again, so contacts, chat history and invite links keep working. What you do lose:

* Messages and files not yet delivered at the time of the reset.
* Reachability until you reopen the app: nobody can message you until your client has registered again.

For real use, choose a paid plan and mount a disk at `/data`.

---

## Screenshots

| Encryption inspector | Safety number |
|---|---|
| ![Inspector](docs/screenshots/inspector.png) | ![Safety](docs/screenshots/safety.png) |
| **What the server knows about you (live)** | **Invite (QR + link)** |
| ![Server view](docs/screenshots/server-view.png) | ![Invite](docs/screenshots/invite.png) |
| **Security center** | **Mobile** |
| ![Security center](docs/screenshots/security.png) | <img src="docs/screenshots/mobile.png" width="260"> |
| **Replies and reactions** | **Key pattern** |
| ![Replies and reactions](docs/screenshots/replies.png) | ![Key pattern](docs/screenshots/key.png) |

Every contact has a **key pattern**: a picture and colour derived from their account ID, which is the hash of their identity key. It helps you recognise people at a glance; it is not a replacement for comparing safety numbers.

The menu on each message opens the **encryption inspector**: the ratchet step, chain counter, whether a post-quantum step happened, and the exact bytes the server saw. The **Security center** fetches the server's complete record about you, so anyone can check the "the server knows nothing" claim for themselves.

---

## How it works

```mermaid
sequenceDiagram
    participant A as Alice's browser
    participant S as Obscura relay (untrusted)
    participant B as Bob's browser
    B->>S: Register: identity keys + signed prekeys (X25519 + ML-KEM-768)
    Note over A,B: Bob sends Alice his invite link (ID + access key in the URL #fragment)
    A->>S: Fetch Bob's prekey bundle (one-time keys handed out once)
    Note over A: Verify signatures, check ID == hash(key)<br/>PQXDH: 4×X25519 + ML-KEM encaps → session key
    A->>S: Sealed envelope for Bob (sender hidden) + Bob's access key
    S-->>B: Push over WebSocket
    Note over B: Open seal → authenticate Alice → PQXDH → ratchet decrypt
    B->>S: Reply: new X25519 + ML-KEM ratchet step
    S-->>A: Push
    Note over A,B: Every reply mixes fresh X25519 + ML-KEM secrets into the root key
```

**Media:** the file is encrypted in the browser, the ciphertext is uploaded to the relay under a random ID, and the decryption key + SHA-256 digest travel inside the end-to-end encrypted message. The recipient verifies, decrypts, and deletes the blob from the server.

**Full specification:** [docs/PROTOCOL.md](docs/PROTOCOL.md) defines every key derivation, wire format and domain-separation string.

### What the server sees

| The server stores / sees | The server never sees |
|---|---|
| Your account ID (a hash of your public key) and public prekeys | Your name, phone, email, password, or contact list |
| Sealed envelopes addressed to you, until you fetch them | Message contents, or **who sent** an envelope |
| Encrypted blobs and their padded sizes, until downloaded | File contents, names, types or exact sizes |
| `SHA-256` of your access key | The access key itself |
| Day you registered; envelope arrival rounded to the hour | IP addresses (not logged), read receipts, timers, profiles, typing or online status (relayed live, never stored) |
| Which account fetched whose prekeys (once, when a new chat starts) | Anything about later messages in that chat |
| If you turned notifications on: your browser's push address | What the push was about: it has no content at all |

---

## Threat model

**Protected against**

* **A malicious or compromised server operator, or anyone who steals the database.** They get public keys, padded ciphertext and routing metadata only. The integration tests read the raw SQLite file and blob store and assert that no plaintext, name, or sender identity appears.
* **Network eavesdroppers**, including "harvest now, decrypt later" collection for a future quantum computer (hybrid X25519 + ML-KEM-768 at session setup *and* on every ratchet step).
* **Key substitution (MITM) by the server.** IDs commit to identity keys; bundle signatures are verified; safety numbers allow manual verification.
* **Later device compromise.** Past messages stay safe (per-message keys are deleted); future messages become safe again after one round trip.
* **Tampering, replay, reordering** of messages and file chunks (AEAD everywhere, header bound as associated data, replay and downgrade rejection).
* **Spam and unsolicited contact.** Only holders of your access key can deliver to you, and blocking rotates it.
* **A stolen laptop or browser profile.** Local data is encrypted under an Argon2id-derived key; the app auto-locks and wipes keys from memory.

**Not protected against (be honest with your users)**

* **A server that serves malicious JavaScript.** This is inherent to web apps: you trust the code your browser loads. Mitigations: run your own instance, always use HTTPS, and pin a known build. A packaged desktop/mobile client would remove this trust.
* **Network-level metadata.** The relay knows the recipient of each envelope, its size and timing, and sees connecting IP addresses at the TCP level (it does not log them). Fetching a contact's prekeys is an authenticated request, so a malicious operator could note that you started a chat with that account (once per contact). Use Tor or a VPN if that matters.
* **Push services, if you turn notifications on.** Google, Mozilla, Apple or Microsoft (whichever runs your browser's push) learns that your device received something from this server, and when. The push has no content, so nothing else. Notifications are off by default.
* **A compromised endpoint**: malware, screen capture, or someone holding the unlocked device. Disappearing messages cannot stop screenshots, and delete for everyone relies on the other person's app: it cannot recall what they already read, copied or saved, and versions from before this feature ignore it.
* **JavaScript memory.** Secrets are zeroised where possible, but a garbage-collected runtime cannot guarantee no copies remain.
* **Not yet supported:** group chats, multiple devices per account, voice/video calls, account recovery (losing the passphrase loses local history, by design).
* **No independent audit.** The primitives are audited libraries; this protocol composition and code have not been reviewed by a third party.

---

## Tests

```bash
npm test              # 109 unit + integration tests (vitest)
npm start &           # then, in another shell:
npx playwright install chromium   # once, if you don't have it
npm run e2e           # 23-step test with two real browsers
```

* **Protocol (21):** PQXDH agreement, signature/KEM tampering, missing one-time keys, 40-message ping-pong, out-of-order and cross-step delayed delivery, replay rejection, bit-flip rejection with session survival, **PQ downgrade rejection**, skipped-key DoS bound, **forward secrecy**, **post-compromise security** (an attacker holding Bob's full state can read the next message but nothing after healing), state persistence.
* **Primitives (17):** sealed-sender hiding + impersonation resistance, attachment truncation/reordering/tamper detection, padding, vault wrong-passphrase and slot-swap detection, safety-number symmetry, request-signature forgery/replay/skew.
* **End to end over a real server (15):** text, receipts, 3 MB video, server-side plaintext scan of the DB and blob store, sealed-sender check on stored envelopes, offline queueing, simultaneous session initiation, WebSocket push, access-key enforcement and block/revoke, disappearing messages, safety numbers, encryption at rest + lock/unlock, prekey exhaustion fallback to the PQ last-resort key, unsigned/forged/replayed request rejection, security headers, account deletion.
* **Search (2):** across chats, case and accents ignored, deleted messages never found, nothing sent to the server.
* **Attacks (9):** locking in the middle of work, two tabs sharing one ratchet, forged `X-Forwarded-For`, uploads from strangers, storage and mailbox flooding, disguised file names, path tricks in attachment references, replayed first messages.
* **Interactions over a real server (8):** voice messages, replies, reactions (changed, taken back, late arrivals, non-emoji rejected), delete for everyone, refusing to delete someone else's message, a deletion that overtakes its message, no files left behind.
* **Installed app (7):** the service worker answers only page loads and the app's own files, never `/v1/` (including percent-encoded tricks, other origins and writes); only complete, storable answers are cached; old versions are removed; the Trusted Types policy can name only `/sw.js`; the manifest and its icons are valid.
* **Notifications (13):** only the push services of Chrome, Firefox, Safari and Windows are accepted as push addresses (internal addresses, look-alike domains, other ports, credentials and `http:` refused); subscribing needs a signed request; a waiting message sends one empty, correctly VAPID-signed push with no sender, text or size; a burst is one push; no push while the app is connected; dead subscriptions are forgotten; the built worker shows only "New message" even for a forged payload.
* **Typing and online (11):** off by default; mutual (sharing alone shows and sends nothing); online, typing and idle arrive live and are never stored or pushed; stops when either side turns it off and after blocking; signals to offline devices are dropped with the same answer; wrong key, swapped sender or recipient, tampering, stale or future timestamps, replays and oversized signals are all rejected.
* **Browser E2E (23 steps):** two isolated Chromium profiles create accounts, exchange an invite, send text, a PNG photo, a WebM video and a PDF, check read receipts, compare safety numbers, inspect the server view, lock/unlock, and assert IndexedDB holds only ciphertext and the page triggers **zero CSP violations**. Also: an axe-core accessibility audit of the install offer and Display dialog in both themes, keyboard dismissal, the service worker's cache holding only app files, the app starting with the network switched off, and notifications: off by default, only a push address reaches the server, and a push shows only "New message". Typing and online status: off by default, shown only once both people share, cleared when typing stops, with an axe-core audit of the chat header.

---

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `./data` | SQLite database and encrypted blobs |
| `WEB_DIR` | `web/dist` | Built web client to serve |
| `MAX_BLOB_MB` | `105` | Max encrypted upload size |
| `ENVELOPE_TTL_DAYS` | `30` | Undelivered messages are deleted after this |
| `BLOB_TTL_DAYS` | `14` | Unclaimed encrypted files are deleted after this |
| `TRUST_PROXY` | `0` | Number of reverse proxies in front of the server (`1` for the Caddy profile). Only that many `X-Forwarded-For` entries are believed |
| `CLIENT_IP_HEADER` | | Header your outermost proxy always overwrites with the visitor's address, e.g. `cf-connecting-ip` behind Cloudflare. Needed on hosts that pass a visitor's own `X-Forwarded-For` through (Render), or rate limits can be dodged |
| `MAX_STORAGE_MB` | `10240` | Ceiling for all encrypted files waiting on the server |
| `HSTS` | `0` | Set `1` when served over HTTPS |
| `REGISTRATIONS_PER_IP_HOUR` | `20` | Sign-up rate limit |
| `PUSH_CONTACT` | `mailto:push@obscura.invalid` | Contact the push services may use about this server (VAPID `sub`): set a `mailto:` or `https:` address of yours. Safari requires a real one |

Server hardening: strict CSP (`default-src 'none'`, no inline scripts, no third-party origins, Trusted Types with a single policy that can only name the service worker), `frame-ancestors 'none'`, `no-referrer`, COOP/CORP, `Permissions-Policy`, per-IP and per-account rate limits, no request logging, SQLite `secure_delete`, container runs as non-root with a read-only filesystem and all capabilities dropped.

---

## Project layout

```
packages/core/       Protocol + client engine (runs in browser and Node)
  src/pqxdh.ts         PQXDH key agreement
  src/ratchet.ts       Hybrid post-quantum Double Ratchet
  src/sealed.ts        Sealed-sender envelopes
  src/attachment.ts    Chunked file encryption
  src/vault.ts         Argon2id encryption at rest
  src/safety.ts        Safety numbers
  src/client/          Messaging engine (sessions, contacts, media, receipts, timers)
server/              Fastify relay: prekeys, sealed mailbox, encrypted blobs, WebSocket push, empty Web Push
web/                 React client (no third-party requests, no analytics)
  sw/sw.ts             Service worker: offline app shell (built into /sw.js)
  src/sw-policy.ts     What the service worker may cache (an allowlist)
  src/notify.ts        Opt-in notifications (Web Push subscription)
scripts/             Browser end-to-end test
docs/PROTOCOL.md     Full protocol specification
```

## License

MIT
