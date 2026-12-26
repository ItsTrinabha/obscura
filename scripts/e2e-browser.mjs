/**
 * Browser end-to-end test: two isolated Chromium profiles (Alice and Bob) use
 * the real web app against a running server. Verifies account creation,
 * invite links, text, photo and video delivery, receipts, safety numbers,
 * lock/unlock, keyboard use, large text, and that the page never violates its Content-Security-Policy.
 * Also captures the README screenshots.
 *
 *   BASE_URL=http://localhost:8080 node scripts/e2e-browser.mjs [--screenshots]
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const SHOTS = process.argv.includes('--screenshots');
const shotDir = 'docs/screenshots';
const exe = process.env.CHROMIUM_PATH || undefined;
const problems = [];
let step = 0;
const log = (s) => console.log(`  ${++step}. ${s}`);
const assert = (c, m) => {
  if (!c) throw new Error('ASSERTION FAILED: ' + m);
};

const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** axe-core audit of part of the page (WCAG 2.2 A and AA). Fails the run on any violation. */
async function audit(page, selector, what) {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axeSource);
  const found = await page.evaluate(
    (sel) => window.axe.run(sel, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)),
    selector,
  );
  assert(found.length === 0, `accessibility problems in ${what}: ${found.join('; ')}`);
}

// The full Chromium in headless mode, not the stripped-down headless shell: the shell never shows notifications.
const browser = await chromium.launch({ executablePath: exe, channel: exe ? undefined : 'chromium', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

// Real media to send, produced by the browser itself: a PNG photo and a VP8/WebM video (MediaRecorder).
let photoBytes, videoBytes;
{
  const ctx = await browser.newContext({ viewport: { width: 640, height: 400 } });
  const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0"><canvas id=c width=640 height=400></canvas><script>
    const c = document.getElementById('c'), g = c.getContext('2d');
    window.draw = (t) => {
      const sky = g.createLinearGradient(0, 0, 0, 400); sky.addColorStop(0, '#1b2a4a'); sky.addColorStop(0.55, '#f08a5d'); sky.addColorStop(1, '#f9d56e');
      g.fillStyle = sky; g.fillRect(0, 0, 640, 400);
      g.fillStyle = '#fff6d5'; g.beginPath(); g.arc(320 + Math.sin(t) * 140, 250 - Math.cos(t) * 30, 46, 0, 7); g.fill();
      g.fillStyle = '#2e1f3e'; g.beginPath(); g.moveTo(0, 400); g.lineTo(0, 300); g.lineTo(140, 210); g.lineTo(260, 290); g.lineTo(380, 190); g.lineTo(520, 280); g.lineTo(640, 230); g.lineTo(640, 400); g.fill();
      g.fillStyle = '#1a1226'; g.beginPath(); g.moveTo(0, 400); g.lineTo(0, 350); g.lineTo(200, 300); g.lineTo(420, 345); g.lineTo(640, 310); g.lineTo(640, 400); g.fill();
    };
    draw(0);
  </script></body>`);
  photoBytes = await p.locator('#c').screenshot({ type: 'png' });
  const b64 = await p.evaluate(async () => {
    const c = document.getElementById('c');
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start(200);
    let t = 0;
    const iv = setInterval(() => window.draw((t += 0.06)), 33);
    await new Promise((r) => setTimeout(r, 3000));
    clearInterval(iv);
    rec.stop();
    await done;
    const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = '';
    for (const x of buf) s += String.fromCharCode(x);
    return btoa(s);
  });
  videoBytes = Buffer.from(b64, 'base64');
  await ctx.close();
}

async function newUser(name, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport, colorScheme: 'dark', permissions: ['clipboard-read', 'clipboard-write', 'microphone'] });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/WebSocket connection .* failed|ERR_INTERNET_DISCONNECTED/.test(t)) problems.push(`[${name} console] ${t}`);
    if (/Content Security Policy|Refused to/.test(t)) problems.push(`[${name} CSP] ${t}`);
  });
  page.on('pageerror', (e) => problems.push(`[${name} pageerror] ${e.message}`));
  return { ctx, page, name };
}

async function register(u, passphrase) {
  await u.page.getByLabel('Your name').fill(u.name);
  await u.page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await u.page.getByLabel('Passphrase again').fill(passphrase);
  await u.page.getByRole('button', { name: 'Create my key' }).click();
  await u.page.getByRole('img', { name: 'Your key pattern' }).waitFor({ timeout: 30000 });
  if (SHOTS && u.name === 'Alice') await u.page.screenshot({ path: `${shotDir}/key.png` });
  await u.page.getByRole('button', { name: /Skip for now|Open your invite/ }).click();
  await u.page.getByText('connected', { exact: true }).waitFor({ timeout: 30000 });
}

console.log('Obscura browser E2E against', BASE);
const alice = await newUser('Alice');
await alice.page.goto(BASE);
await alice.page.getByRole('button', { name: 'Create my key' }).waitFor();
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/welcome.png` });
await register(alice, 'correct horse battery staple 42');
log('Alice created an account (keys generated in-browser, vault sealed with Argon2id)');

await alice.page.getByRole('button', { name: 'New chat' }).click();
await alice.page.getByRole('button', { name: /Invite someone/ }).click();
const link = await alice.page.getByLabel('Invite link').inputValue();
assert(/#\/invite\/[a-z2-7]{32}\./.test(link), 'invite link format');
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/invite.png` });
await alice.page.getByRole('button', { name: 'Close' }).click();
log('Alice copied her invite link');

const bob = await newUser('Bob');
await bob.page.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
await bob.page.getByText('Create an account to open the invite you received.').waitFor();
await register(bob, 'another very long passphrase 99');
await bob.page.getByRole('button', { name: 'Start encrypted chat' }).click();
await bob.page.getByText('Verify safety number').waitFor();
log('Bob opened the invite, created an account and ran PQXDH with Alice');

const bobChat = alice.page.getByRole('button', { name: /^Bob/ });
await bobChat.waitFor({ timeout: 15000 });
log('Alice sees Bob appear in real time (sealed-sender hello over WebSocket)');

// Keyboard only: open the chat and land in the message box; dialogs close with Escape and return focus.
await bobChat.focus();
await alice.page.keyboard.press('Enter');
await alice.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Message Bob');
const options = alice.page.getByRole('button', { name: 'Chat options' });
await options.focus();
await alice.page.keyboard.press('Enter');
await alice.page.getByRole('dialog', { name: 'Bob' }).waitFor();
await alice.page.keyboard.press('Escape');
await alice.page.getByRole('dialog').waitFor({ state: 'detached' });
await alice.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Chat options');
log('Chats and dialogs work with the keyboard alone, and focus returns where it was');

await alice.page.getByLabel(/^Message (Bob|Alice)$/).fill('Hi Bob! This is end-to-end encrypted with post-quantum keys.');
await alice.page.keyboard.press('Enter');
await bob.page.getByRole('log').getByText('Hi Bob! This is end-to-end encrypted with post-quantum keys.').waitFor({ timeout: 15000 });
log('Text message delivered and decrypted');

await bob.page.getByLabel(/^Message (Bob|Alice)$/).fill('Got it. Sending you a photo and a video.');
await bob.page.keyboard.press('Enter');
await alice.page.getByRole('log').getByText('Got it. Sending you a photo and a video.').waitFor({ timeout: 15000 });

// Photo: a real PNG (a screenshot of Alice's own screen), sent through the file picker.
const png = photoBytes;
await bob.page.locator('input[type=file]').setInputFiles({ name: 'sunset.png', mimeType: 'image/png', buffer: png });
await bob.page.locator('input[type=file]').setInputFiles({ name: 'timelapse.webm', mimeType: 'video/webm', buffer: videoBytes });
await bob.page.locator('input[type=file]').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% Obscura test document\n') });
await alice.page.locator('.bubble img[alt="Photo: sunset.png"]').waitFor({ timeout: 30000 });
await alice.page.locator('.bubble video').waitFor({ timeout: 30000 });
await alice.page.getByRole('log').getByText('notes.pdf').waitFor({ timeout: 30000 });
const imgOk = await alice.page.locator('.bubble img[alt="Photo: sunset.png"]').evaluate((img) => img.complete && img.naturalWidth > 0);
assert(imgOk, 'image decoded and rendered');
const videoOk = await alice.page.locator('.bubble video').evaluate(
  (v) => new Promise((res) => (v.readyState >= 1 ? res(v.duration > 0) : v.addEventListener('loadedmetadata', () => res(v.duration > 0), { once: true }))),
);
assert(videoOk, 'video decoded and playable');
log(`Photo (${png.length} B), video (${videoBytes.length} B) and PDF delivered, decrypted and rendered`);

await alice.page.getByLabel(/^Message (Bob|Alice)$/).fill('Beautiful. The server only ever saw ciphertext.');
await alice.page.keyboard.press('Enter');
await bob.page.getByRole('log').getByText('Beautiful. The server only ever saw ciphertext.').waitFor();
await alice.page.locator('.bubble-row.out').last().locator('.read').waitFor({ timeout: 15000 });
log('Read receipt (also end-to-end encrypted) came back');

// Re-open the chat: it must end up at the newest message even though the photo decodes late.
const atEnd = () => alice.page.waitForFunction(() => {
  const m = document.querySelector('.messages'), i = m?.querySelector('img');
  return i?.naturalWidth && m.scrollHeight > m.clientHeight && m.scrollHeight - m.scrollTop - m.clientHeight < 4;
});
await alice.page.setViewportSize({ width: 390, height: 844 });
await alice.page.getByRole('button', { name: 'Back to chats' }).click();
await bobChat.click();
await atEnd();
log('Opening a chat with media scrolls to the newest message');

// Largest text on a phone: nothing may spill sideways.
await alice.page.getByRole('button', { name: 'Back to chats' }).click();
await alice.page.getByRole('button', { name: 'Display' }).click();
for (let i = 0; i < 3; i++) await alice.page.getByRole('button', { name: 'Larger text' }).click();
await alice.page.getByText('Text size: Largest').waitFor();
await alice.page.keyboard.press('Escape');
const fits = () => alice.page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.strips, .messages, .composer, .chat-head')].every((e) => e.scrollWidth <= e.clientWidth + 1));
assert(await fits(), 'chat list fits at the largest text size');
assert((await alice.page.locator('.strip-main').first().evaluate((e) => getComputedStyle(e).flexDirection)) === 'column', 'chat list switches to its large-text layout');
await bobChat.click();
await atEnd();
assert(await fits(), 'conversation fits at the largest text size');
await alice.page.getByRole('button', { name: 'Back to chats' }).click();
await alice.page.getByRole('button', { name: 'Display' }).click();
for (let i = 0; i < 3; i++) await alice.page.getByRole('button', { name: 'Smaller text' }).click();
await alice.page.keyboard.press('Escape');
await bobChat.click();
await alice.page.setViewportSize({ width: 1280, height: 800 });
log('Largest text size fits a phone screen');

if (SHOTS) {
  await alice.page.setViewportSize({ width: 1280, height: 1080 });
  await alice.page.waitForTimeout(300);
  await alice.page.locator('.messages').evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await alice.page.waitForTimeout(300);
  await alice.page.screenshot({ path: `${shotDir}/chat.png` });
  await alice.page.setViewportSize({ width: 1280, height: 800 });
}

// Reply, reactions and delete for everyone, as both people see them
const menuFor = (u, text) => u.page.locator('.bubble', { hasText: text }).last().getByRole('button', { name: /Options for message/ });
await menuFor(bob, 'Beautiful.').click();
await bob.page.getByRole('button', { name: 'React with heart' }).click();
await alice.page.getByRole('img', { name: 'Bob reacted with heart' }).waitFor({ timeout: 15000 });
await menuFor(bob, 'Beautiful.').click();
await bob.page.getByRole('button', { name: 'Reply', exact: true }).click();
await bob.page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Message Alice');
await bob.page.keyboard.type('Exactly the point.');
await bob.page.keyboard.press('Enter');
const reply = alice.page.locator('.bubble', { hasText: 'Exactly the point.' });
await reply.getByRole('button', { name: /In reply to You/ }).waitFor({ timeout: 15000 });
if (SHOTS) {
  await alice.page.waitForTimeout(500);
  await alice.page.screenshot({ path: `${shotDir}/replies.png` });
}
log('Reactions and replies reach the other side');

await bob.page.getByLabel(/^Message Alice$/).fill('Oops, wrong chat');
await bob.page.keyboard.press('Enter');
await alice.page.getByRole('log').getByText('Oops, wrong chat').waitFor({ timeout: 15000 });
bob.page.once('dialog', (d) => d.accept());
await menuFor(bob, 'Oops, wrong chat').click();
await bob.page.getByRole('button', { name: 'Delete for everyone' }).click();
await alice.page.getByRole('log').getByText('Bob deleted this message').waitFor({ timeout: 15000 });
assert((await alice.page.getByText('Oops, wrong chat').count()) === 0, 'deleted text is gone from the other screen');
await menuFor(alice, 'Exactly the point.').click();
assert((await alice.page.getByRole('button', { name: 'Delete for everyone' }).count()) === 0, "no delete-for-everyone on someone else's message");
await alice.page.keyboard.press('Escape');
log('Delete for everyone erases the message on both screens');

// Voice message: record, cancel, send, play
await bob.page.getByRole('button', { name: 'Record a voice message' }).click();
await bob.page.getByText('Recording', { exact: true }).waitFor();
await bob.page.keyboard.press('Escape');
await bob.page.getByRole('button', { name: 'Record a voice message' }).click();
await bob.page.getByText('0:02', { exact: true }).waitFor();
await bob.page.getByRole('button', { name: 'Send voice message' }).click();
const voice = alice.page.getByRole('group', { name: /^Voice message from Bob, 0:0[23]$/ });
await voice.waitFor({ timeout: 15000 });
assert((await alice.page.getByRole('group', { name: /^Voice message from/ }).count()) === 1, 'the cancelled recording was not sent');
await voice.getByRole('button', { name: 'Play' }).click();
await alice.page.waitForFunction(() => Number(document.querySelector('.voice input').value) > 0.5);
await voice.getByRole('button', { name: 'Pause' }).click();
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/voice.png` });
log('Voice message recorded, delivered and played; cancelling sends nothing');

// Typing and online status: off by default, shown only when both share, gone when typing stops
for (const u of [alice, bob]) {
  await u.page.getByRole('button', { name: 'Display' }).click();
  const share = u.page.getByRole('switch', { name: 'Share typing and online status' });
  assert((await share.getAttribute('aria-checked')) === 'false', 'status sharing is off by default');
  await share.click();
  await u.page.getByText('Sharing typing and online status.').waitFor();
  if (u === alice) await audit(u.page, '.modal', 'the typing and online setting');
  await u.page.keyboard.press('Escape');
}
const presence = alice.page.locator('.chat-head .presence');
await presence.filter({ hasText: 'Bob is online' }).waitFor({ timeout: 15000 });
await bob.page.getByLabel('Message Alice').pressSequentially('Typing slowly', { delay: 40 });
await presence.filter({ hasText: 'Bob is typing' }).waitFor({ timeout: 15000 });
await audit(alice.page, '.chat-head', 'the chat header showing typing');
await bob.page.getByLabel('Message Alice').fill('');
await presence.filter({ hasText: 'Bob is online' }).waitFor({ timeout: 15000 });
log('Typing and online status appear only when both share, and go away when typing stops');

// Search: across chats, opens the right message, and changes nothing on the server
const before = await alice.page.evaluate(() => performance.getEntriesByType('resource').length);
await alice.page.getByRole('button', { name: 'Search messages' }).click();
await alice.page.getByRole('searchbox', { name: 'Search all chats' }).fill('CIPHERTEXT');
const hit = alice.page.getByRole('navigation', { name: 'Search results' }).getByRole('button').first();
await hit.waitFor();
assert((await hit.locator('mark').first().innerText()).toLowerCase() === 'ciphertext', 'match is highlighted');
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/search.png` });
assert((await alice.page.evaluate(() => performance.getEntriesByType('resource').length)) === before, 'searching makes no network requests');
await hit.click();
await alice.page.waitForFunction(() => document.activeElement?.closest('.bubble')?.textContent?.includes('ciphertext'));
await alice.page.getByRole('searchbox').press('Escape');
await alice.page.getByRole('searchbox').waitFor({ state: 'detached' });
await alice.page.waitForFunction(() => document.activeElement?.id === 'open-search');
log('Search finds messages on this device only and jumps to them');

// Inspector
await alice.page.locator('.bubble-row.in .msg-menu').first().click();
await alice.page.getByRole('button', { name: 'How this was encrypted' }).click();
await alice.page.getByText('What the server saw').waitFor();
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/inspector.png` });
await alice.page.getByRole('button', { name: 'Close' }).click();
log('Encryption inspector shows the per-message ratchet state');

// Safety numbers match across both browsers
await alice.page.getByRole('button', { name: /Verify safety number/ }).click();
const sa = (await alice.page.locator('.safety').innerText()).replace(/\D/g, '');
await bob.page.getByRole('button', { name: /Verify safety number/ }).click();
const sb = (await bob.page.locator('.safety').innerText()).replace(/\D/g, '');
assert(sa.length === 60 && sa === sb, 'safety numbers match');
await alice.page.getByLabel('Compare safety number').fill(sb);
await alice.page.getByText('They match.').waitFor();
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/safety.png` });
await alice.page.getByRole('button', { name: /Mark as verified/ }).click();
await alice.page.getByRole('button', { name: 'Close' }).click();
await bob.page.getByRole('button', { name: 'Close' }).click();
log('Safety numbers are identical in both browsers (60 digits)');

// Security center: what the server knows
await alice.page.getByRole('button', { name: /Security/ }).click();
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/security.png` });
await alice.page.getByRole('button', { name: 'What the server knows' }).click();
await alice.page.getByText('"accountId"').waitFor();
const serverJson = await alice.page.locator('pre.json').innerText();
assert(!serverJson.includes('Alice') && !serverJson.includes('Bob'), 'server view holds no names');
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/server-view.png` });
await alice.page.getByRole('button', { name: 'Close' }).click();
log('Server view contains no names, contacts or content');

// Lock + unlock
await alice.page.getByRole('button', { name: /Lock/ }).first().click();
await alice.page.getByRole('button', { name: 'Unlock' }).waitFor();
if (SHOTS) await alice.page.screenshot({ path: `${shotDir}/locked.png` });
await alice.page.getByLabel('Passphrase').fill('wrong passphrase');
await alice.page.getByRole('button', { name: 'Unlock' }).click();
await alice.page.getByText('Wrong passphrase.').waitFor({ timeout: 20000 });
await alice.page.getByLabel('Passphrase').fill('correct horse battery staple 42');
await alice.page.getByRole('button', { name: 'Unlock' }).click();
await bobChat.click();
await alice.page.getByRole('log').getByText('Beautiful. The server only ever saw ciphertext.').first().waitFor();
log('Lock wipes keys; wrong passphrase rejected; correct one restores the encrypted history');

// A second tab takes over and the first one locks itself
const second = await alice.ctx.newPage();
await second.goto(BASE);
await second.getByLabel('Passphrase').fill('correct horse battery staple 42');
await second.getByRole('button', { name: 'Unlock' }).click();
await alice.page.getByText(/opened in another tab/).waitFor({ timeout: 15000 });
await second.getByRole('button', { name: /^Bob/ }).click();
await second.getByLabel('Message Bob').fill('Writing from the second tab');
await second.keyboard.press('Enter');
await bob.page.getByRole('log').getByText('Writing from the second tab').waitFor({ timeout: 15000 });
await second.close();
log('Opening a second tab locks the first, so keys are never used twice');

// IndexedDB holds only ciphertext
const leaks = await alice.page.evaluate(async () => {
  const db = await new Promise((r) => {
    const q = indexedDB.open('obscura');
    q.onsuccess = () => r(q.result);
  });
  const all = await new Promise((r) => {
    const q = db.transaction('kv').objectStore('kv').getAll();
    q.onsuccess = () => r(q.result);
  });
  const text = all.map((v) => new TextDecoder('latin1').decode(new Uint8Array(v))).join('');
  // Records are JSON, so a leaked name would appear as "name":"Bob". A bare 3-letter word turns up in
  // about 2% of runs by chance in this much random ciphertext.
  return ['Hi Bob', 'photo and a video', '"name":"Bob"', '"Bob"', 'sunset.png', 'secretKey'].filter((s) => text.includes(s));
});
assert(leaks.length === 0, 'IndexedDB leaks: ' + leaks.join(','));
log('Browser storage (IndexedDB) contains only ciphertext');

// Install as an app: the offer is accessible, the offline shell caches the app and never data
{
  const p = alice.page; // locked itself when the second tab took over
  await p.getByLabel('Passphrase').fill('correct horse battery staple 42');
  await p.getByRole('button', { name: 'Unlock' }).click();
  await p.getByRole('button', { name: 'New chat' }).waitFor({ timeout: 20000 });
  await p.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = async () => {};
    e.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(e);
  });
  const offer = p.getByRole('complementary', { name: 'Install Obscura' });
  await offer.waitFor();
  for (const theme of ['Darkroom', 'Daylight']) {
    await p.getByRole('button', { name: 'Display' }).click();
    await p.getByRole('button', { name: theme }).click();
    await p.getByRole('button', { name: 'Install Obscura' }).waitFor(); // the Display dialog offers it too
    await audit(p, '.modal', `the Display dialog (${theme})`);
    await p.keyboard.press('Escape');
    await audit(p, '.install', `the install offer (${theme})`);
  }
  await p.getByRole('button', { name: 'Display' }).click();
  await p.getByRole('button', { name: 'Match device' }).click();
  await p.keyboard.press('Escape');
  await offer.getByRole('button', { name: 'Not now' }).focus();
  await p.keyboard.press('Enter');
  await offer.waitFor({ state: 'detached' });
  await p.waitForFunction(() => document.activeElement?.classList.contains('new-chat'));

  // Notifications: off by default; turning them on gives the server only a push endpoint, and a push shows
  // only "New message". The browser's push service is stubbed: a test must not depend on Google's servers.
  await alice.ctx.grantPermissions(['notifications']);
  await p.evaluate(() => {
    let sub = null;
    PushManager.prototype.getSubscription = async () => sub;
    PushManager.prototype.subscribe = async (o) =>
      (sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-test-subscription', options: { applicationServerKey: o.applicationServerKey.buffer }, unsubscribe: async () => ((sub = null), true) });
  });
  await p.getByRole('button', { name: 'Display' }).click();
  const notify = p.getByRole('switch', { name: 'Notify me' });
  assert((await notify.getAttribute('aria-checked')) === 'false', 'notifications are off by default');
  await notify.click();
  await p.getByText('Notifications are on.').waitFor();
  assert((await notify.getAttribute('aria-checked')) === 'true', 'notifications switched on');
  await audit(p, '.modal', 'the notifications setting');
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /Security/ }).click();
  await p.getByRole('button', { name: 'What the server knows' }).click();
  await p.getByText('"pushEndpoint": "https://fcm.googleapis.com/fcm/send/e2e-test-subscription"').waitFor();
  await p.getByRole('button', { name: 'Close' }).click();
  const cdp = await alice.ctx.newCDPSession(p);
  const registrationId = new Promise((r) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && r(e.registrations[0].registrationId)));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(BASE).origin, registrationId: await registrationId, data: 'Bob: meet me at six' });
  // waitForFunction does not wait for a promise, so poll inside the page.
  const shown = await p.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    for (let i = 0; i < 100; i++) {
      const list = await reg.getNotifications();
      if (list.length) return list.map((n) => `${n.title}|${n.body}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    return [];
  });
  assert(shown.length === 1 && shown[0] === 'Obscura|New message', 'a push shows only "New message": ' + shown.join(','));
  await cdp.detach();
  await p.getByRole('button', { name: 'Display' }).click();
  await notify.click();
  await p.getByText('Notifications are off.').waitFor();
  await p.keyboard.press('Escape');
  log('Notifications are opt-in, give the server only a push endpoint, and say only "New message"');

  const manifest = await p.evaluate(async () => {
    const href = document.querySelector('link[rel=manifest]').href;
    return (await fetch(href)).json();
  });
  assert(manifest.display === 'standalone' && manifest.icons.length >= 3, 'web app manifest');
  const sw = await p.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) keys.push(new URL(r.url).pathname);
    return { scope: new URL(reg.scope).pathname, keys, controlled: !!navigator.serviceWorker.controller };
  });
  assert(sw.scope === '/' && sw.controlled, 'service worker controls the page');
  assert(sw.keys.includes('/') && sw.keys.some((k) => k.startsWith('/assets/')), 'app shell cached: ' + JSON.stringify(sw.keys));
  assert(!sw.keys.some((k) => k.startsWith('/v1')), 'no API responses or encrypted blobs cached: ' + sw.keys.filter((k) => k.startsWith('/v1')).join(','));
  const cached = await p.evaluate(async () => {
    let text = '';
    for (const name of await caches.keys()) {
      const c = await caches.open(name);
      for (const r of await c.keys()) if (!/\.(woff2?|png)$/.test(r.url)) text += await (await c.match(r)).text();
    }
    return text;
  });
  assert(!['Hi Bob', 'photo and a video', 'sunset.png', 'Bob'].some((s) => cached.includes(s)), 'cache holds no messages or names');
  await alice.ctx.setOffline(true);
  await p.reload();
  await p.getByRole('button', { name: 'Unlock' }).waitFor({ timeout: 15000 });
  await alice.ctx.setOffline(false);
  log('Installable: accessible install offer, manifest, offline app shell, nothing but the app in the cache');
}

if (SHOTS) {
  await bob.page.setViewportSize({ width: 390, height: 844 });
  await bob.page.waitForTimeout(300);
  await bob.page.screenshot({ path: `${shotDir}/mobile.png` });
}

await browser.close();
if (problems.length) {
  console.error('\nProblems detected:\n' + problems.join('\n'));
  process.exit(1);
}
console.log(`\nAll ${step} browser checks passed. No CSP violations, no page errors.`);
