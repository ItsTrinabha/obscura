import { ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import type { Contact, Message, ObscuraClient, ServerView } from '@obscura/core';
import { DEFAULT_KDF, formatDuration, fromB64, REACTIONS, toHex } from '@obscura/core';
import { Block, Close, Copy, Download, LinkIcon, Lock, Pencil, QR, Reply, ShieldCheck, Trash } from './Icons';
import { KeyPattern, Perforations } from './KeyPattern';
import { formatBytes, reactionName, summary, TIMERS } from '../format';
import { Prefs, SIZES } from '../prefs';
import { isAppleMobile, isStandalone, useInstall } from '../pwa';
import { disableNotifications, enableNotifications, notifySupported, notifyWanted } from '../notify';

/** Native <dialog>: the browser traps focus, makes the page behind inert and handles Escape. */
export function Modal(props: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${props.wide ? 'wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      // Browsers may skip "cancel" and close directly, e.g. on a repeated Escape.
      onClose={() => !ref.current?.open && props.onClose()}
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <div className="modal-inner">
        <Perforations />
        <header>
          <h2 id={titleId}>{props.title}</h2>
          <button className="icon" onClick={props.onClose} aria-label="Close">
            <Close />
          </button>
        </header>
        <div className="modal-body">{props.children}</div>
      </div>
    </dialog>
  );
}

/** QR rendered as SVG markup we generate ourselves (no third-party network calls, CSP-safe). */
function QrCode({ text }: { text: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }, [text]);
  const src = useMemo(() => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), [svg]);
  useEffect(() => () => URL.revokeObjectURL(src), [src]);
  return <img className="qr" src={src} alt="QR code" />;
}

export function InviteModal(props: { client: ObscuraClient; onClose: () => void }) {
  const [link, setLink] = useState(() => props.client.inviteLink(location.origin));
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Your invite" onClose={props.onClose}>
      <p>
        Anyone with this link can start an encrypted chat with you. Nobody else can even deliver a message to you: the
        server requires the secret access key inside the link.
      </p>
      <div className="invite-cards">
        <KeyPattern id={props.client.accountId} lit label="Your key pattern" />
        <QrCode text={link} />
      </div>
      <div className="copy-row">
        <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
        <button
          className="primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              // Clipboard API needs HTTPS; fall back to selecting the text.
              (document.querySelector('input[aria-label="Invite link"]') as HTMLInputElement | null)?.select();
            }
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="fine">
        The secret part comes after <code>#</code>, which browsers never send to any server. Your ID is a hash of your
        identity key, so the link also pins your key: the server cannot swap it.
      </p>
      <button
        className="link danger"
        disabled={busy}
        onClick={async () => {
          if (!confirm('Revoke this link? Existing contacts automatically receive your new key. Anyone who only has the old link will no longer reach you.')) return;
          setBusy(true);
          await props.client.rotateAccessKey();
          setLink(props.client.inviteLink(location.origin));
          setBusy(false);
          setCopied(false);
        }}
      >
        Revoke this link and make a new one
      </button>
    </Modal>
  );
}

export function AddContactModal(props: { client: ObscuraClient; initialLink?: string; onClose: () => void; onAdded: (c: Contact) => void }) {
  const [link, setLink] = useState(props.initialLink ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Add a contact" onClose={props.onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            props.onAdded(await props.client.addContact(link.trim(), name.trim() || undefined));
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <p>Paste the invite link they shared with you.</p>
        <input placeholder="https://…/#/invite/…" value={link} onChange={(e) => setLink(e.target.value)} autoFocus aria-label="Invite link" />
        <input placeholder="Nickname (optional, stays on this device)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nickname" />
        <button className="primary" disabled={busy || !link.trim()}>
          {busy ? 'Running PQXDH key agreement…' : 'Start encrypted chat'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function SafetyModal(props: { client: ObscuraClient; contact: Contact; onClose: () => void }) {
  const [sn, setSn] = useState<{ digits: string; groups: string[] } | null>(null);
  const [verified, setVerified] = useState(props.contact.verified);
  const [compare, setCompare] = useState('');
  useEffect(() => {
    void props.client.safetyNumber(props.contact.id).then(setSn);
  }, [props.client, props.contact.id]);
  const cleaned = compare.replace(/\D/g, '');
  return (
    <Modal title={`Verify ${props.contact.name}`} onClose={props.onClose}>
      {!sn ? (
        <p>Send a message first so your devices can exchange keys.</p>
      ) : (
        <>
          <p>
            Compare these numbers with {props.contact.name} in person or on a call. If they match, nobody (not even the
            server operator) is intercepting your conversation.
          </p>
          <div className="safety">
            {sn.groups.map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </div>
          <QrCode text={`obscura-safety:${sn.digits}`} />
          <input placeholder="Or paste the number they sent you to compare" value={compare} onChange={(e) => setCompare(e.target.value)} aria-label="Compare safety number" />
          {cleaned.length === 60 && (cleaned === sn.digits ? <p className="ok" role="status">They match.</p> : <p className="error" role="alert">They do NOT match. Do not trust this conversation.</p>)}
          <button
            className={verified ? '' : 'primary'}
            onClick={async () => {
              await props.client.setVerified(props.contact.id, !verified);
              setVerified(!verified);
            }}
          >
            {verified ? 'Clear verification' : (
              <>
                <ShieldCheck size={16} /> Mark as verified
              </>
            )}
          </button>
        </>
      )}
    </Modal>
  );
}

export function InspectorModal(props: { client: ObscuraClient; message: Message; contact: Contact; onClose: () => void }) {
  const c = props.message.crypto!;
  const head = toHex(fromB64(c.envelopeHead)).replace(/(.{2})/g, '$1 ').trim();
  const rows: [string, ReactNode][] = [
    ['Direction', props.message.dir === 'out' ? `You → ${props.contact.name}` : `${props.contact.name} → You`],
    ['Message type', c.kind === 'prekey' ? 'PQXDH session setup + first ratchet message' : 'Double Ratchet message'],
    ['Key agreement', c.kind === 'prekey' ? 'X25519 ×4 + ML-KEM-768 encapsulation (PQXDH)' : 'Established session'],
    ['Ratchet step', `#${c.ratchetStep}${c.pqRatchet ? ' (X25519 + ML-KEM-768 hybrid step)' : ' (initial chain, PQ-seeded by PQXDH)'}`],
    ['Message number in chain', String(c.counter)],
    ['Message key', 'Single-use, derived by HMAC-SHA256 chain, deleted after use'],
    ['Cipher', 'XChaCha20-Poly1305 (header bound as associated data)'],
    ['Padding', 'ISO 7816-4 to 256-byte blocks (length hidden)'],
    ['Envelope', `Sealed sender, ${formatBytes(c.envelopeBytes)} on the wire`],
  ];
  return (
    <Modal title="Encryption details" onClose={props.onClose} wide>
      <table className="kv">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{k}</th>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>What the server saw</h3>
      <ul className="seen">
        <li>
          Recipient: <code>{props.message.dir === 'out' ? props.contact.id : props.client.accountId}</code>
        </li>
        <li>Sender: unknown (sealed sender: the sender's identity is inside the encryption)</li>
        <li>Content: {formatBytes(c.envelopeBytes)} of random-looking bytes, starting with:</li>
      </ul>
      <pre className="hex">{head} …</pre>
    </Modal>
  );
}

export function SecurityModal(props: { client: ObscuraClient; onClose: () => void; onDestroyed: () => void }) {
  const [tab, setTab] = useState<'protocol' | 'server' | 'device'>('protocol');
  const [view, setView] = useState<ServerView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (tab === 'server' && !view) props.client.serverView().then(setView, (e) => setErr(e.message));
  }, [tab, view, props.client]);
  return (
    <Modal title="Security center" onClose={props.onClose} wide>
      <nav className="tabs">
        <button aria-pressed={tab === 'protocol'} className={tab === 'protocol' ? 'on' : ''} onClick={() => setTab('protocol')}>
          Protocol
        </button>
        <button aria-pressed={tab === 'server'} className={tab === 'server' ? 'on' : ''} onClick={() => setTab('server')}>
          What the server knows
        </button>
        <button aria-pressed={tab === 'device'} className={tab === 'device' ? 'on' : ''} onClick={() => setTab('device')}>
          This device
        </button>
      </nav>
      {tab === 'protocol' && (
        <ul className="proto">
          <li>
            <b>PQXDH key agreement.</b> X25519 (4 Diffie-Hellman operations) combined with ML-KEM-768 (NIST FIPS 203).
            Breaking a session requires breaking both, so traffic recorded today stays safe from future quantum computers.
          </li>
          <li>
            <b>Hybrid post-quantum Double Ratchet.</b> Every reply mixes a fresh X25519 and a fresh ML-KEM-768 secret into
            the root key. Each message has its own key that is deleted after use (forward secrecy), and a stolen key heals
            after one round trip (post-compromise security).
          </li>
          <li>
            <b>Sealed sender.</b> Envelopes are encrypted to the recipient's identity key with the sender hidden inside.
            The server knows who a message is for, never who it is from.
          </li>
          <li>
            <b>Encrypted media.</b> Photos, videos and files are encrypted in 64 KiB chunks (XChaCha20-Poly1305 STREAM)
            with a fresh key per file, padded with Padmé to hide size, and deleted from the server once downloaded.
          </li>
          <li>
            <b>Self-authenticating IDs.</b> Your ID is the hash of your identity key, so a malicious server cannot
            substitute keys for a contact you added by link. Safety numbers let you verify in person.
          </li>
          <li>
            <b>Invite-only reachability.</b> Delivering a message requires your secret access key. Blocking someone
            rotates it.
          </li>
          <li>
            <b>Encrypted at rest.</b> Keys, messages and media on this device are encrypted under a key derived from your
            passphrase with Argon2id. The app locks itself after 10 minutes of inactivity.
          </li>
          <li>
            <b>No identifiers.</b> No phone number, email, or password. Requests are signed with your Ed25519 key, and
            the server does not log IP addresses.
          </li>
        </ul>
      )}
      {tab === 'server' && (
        <>
          <p>This is the complete record the server holds for your account, fetched live:</p>
          {err && <p className="error" role="alert">{err}</p>}
          <pre className="json">{view ? JSON.stringify(view, null, 2) : 'Loading…'}</pre>
        </>
      )}
      {tab === 'device' && (
        <div className="device">
          <table className="kv">
            <tbody>
              <tr>
                <th scope="row">Your ID</th>
                <td className="mono">{props.client.accountId}</td>
              </tr>
              <tr>
                <th scope="row">Vault</th>
                <td>
                  Argon2id, {DEFAULT_KDF.memoryKiB / 1024} MiB, {DEFAULT_KDF.iterations} passes → XChaCha20-Poly1305
                </td>
              </tr>
              <tr>
                <th scope="row">Auto-lock</th>
                <td>After 10 minutes of inactivity</td>
              </tr>
            </tbody>
          </table>
          <button
            className="danger-btn"
            onClick={async () => {
              if (!confirm('Permanently delete your account from the server and erase everything on this device? This cannot be undone.')) return;
              try {
                await props.client.destroyEverything();
              } catch {
                /* local wipe still happened */
              }
              props.onDestroyed();
            }}
          >
            Delete account and erase this device
          </button>
        </div>
      )}
    </Modal>
  );
}

export function NewChatModal(props: { onInvite: () => void; onAdd: () => void; onClose: () => void }) {
  return (
    <Modal title="New chat" onClose={props.onClose}>
      <div className="menu-list">
        <button onClick={props.onInvite}>
          <QR size={24} />
          <span>
            <b>Invite someone</b>
            Show your QR code or send your link
          </span>
        </button>
        <button onClick={props.onAdd}>
          <LinkIcon size={24} />
          <span>
            <b>I have an invite</b>
            Paste a link someone sent you
          </span>
        </button>
      </div>
    </Modal>
  );
}

export function MessageModal(props: { client: ObscuraClient; message: Message; contact: Contact; onClose: () => void; onReply: () => void; onInspect: () => void; onToast: (s: string) => void }) {
  const { client, message: m, contact } = props;
  // Nothing to react or reply to when it was deleted, never arrived, or they cannot be reached.
  const canTalk = !m.deleted && m.status !== 'failed' && m.status !== 'sending' && !contact.blocked && !!contact.accessKey;
  const fail = (e: unknown) => props.onToast((e as Error).message);
  return (
    <Modal title="Message" onClose={props.onClose}>
      <p className="quoted">{m.text ?? (m.file?.voice ? summary(m) : m.file?.name) ?? summary(m)}</p>
      {canTalk && (
        <div className="reactions-bar" role="group" aria-label="React">
          {REACTIONS.map((e) => (
            <button
              key={e}
              aria-label={`React with ${reactionName(e)}`}
              aria-pressed={m.reactions?.me === e}
              onClick={() => {
                void client.react(contact.id, m.id, m.reactions?.me === e ? null : e).catch(fail);
                props.onClose();
              }}
            >
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="menu-list">
        {canTalk && (
          <button onClick={props.onReply}>
            <Reply /> Reply
          </button>
        )}
        {m.text && (
          <button
            onClick={() => {
              navigator.clipboard.writeText(m.text!).then(() => props.onToast('Copied'), () => props.onToast('Your browser blocked copying'));
              props.onClose();
            }}
          >
            <Copy /> Copy text
          </button>
        )}
        {m.file?.state === 'ready' && (
          <button
            onClick={async () => {
              try {
                const data = await client.getFile(m.file!.fileId);
                if (!data) throw new Error('This file is no longer on this device');
                const url = URL.createObjectURL(new Blob([data.slice().buffer], { type: 'application/octet-stream' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = m.file!.name;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 10_000);
                props.onClose();
              } catch (e) {
                fail(e);
              }
            }}
          >
            <Download /> Save to this device
          </button>
        )}
        {m.crypto && (
          <button onClick={props.onInspect}>
            <Lock size={22} /> How this was encrypted
          </button>
        )}
        {canTalk && m.dir === 'out' && (
          <button
            className="danger"
            onClick={async () => {
              if (!confirm(`Delete this message for you and ${contact.name}? They may have already read, copied or saved it.`)) return;
              await client.deleteForEveryone(contact.id, m.id).catch(fail);
              props.onClose();
            }}
          >
            <Trash /> Delete for everyone
          </button>
        )}
        <button
          className="danger"
          onClick={async () => {
            if (!m.deleted && !confirm(`Delete this message from your device? ${contact.name} will still have their copy.`)) return;
            await client.deleteMessage(contact.id, m.id).catch(fail);
            props.onClose();
          }}
        >
          <Trash /> {m.deleted ? 'Remove placeholder' : 'Delete for me'}
        </button>
      </div>
    </Modal>
  );
}

export function ChatOptionsModal(props: { client: ObscuraClient; contact: Contact; onClose: () => void; onSafety: () => void; onToast: (s: string) => void }) {
  const { client, contact } = props;
  const fail = (e: unknown) => props.onToast((e as Error).message);
  return (
    <Modal title={contact.name} onClose={props.onClose}>
      <label className="field">
        Disappearing messages
        <select value={contact.timer} disabled={contact.blocked || !contact.accessKey} onChange={(e) => void client.setTimer(contact.id, Number(e.target.value)).catch(fail)}>
          {TIMERS.map((t) => (
            <option key={t} value={t}>
              {t ? `Fade after ${formatDuration(t)}` : 'Off'}
            </option>
          ))}
        </select>
      </label>
      <div className="menu-list">
        <button onClick={props.onSafety}>
          <ShieldCheck size={22} /> {contact.verified ? 'Safety number' : 'Verify safety number'}
        </button>
        <button
          onClick={async () => {
            const name = prompt('Rename contact', contact.name);
            if (name?.trim()) await client.renameContact(contact.id, name.trim()).catch(fail);
          }}
        >
          <Pencil /> Rename
        </button>
        {!contact.blocked && (
          <button
            className="danger"
            onClick={async () => {
              if (!confirm(`Block ${contact.name}? Your access key is rotated, so they can no longer deliver anything to you.`)) return;
              try {
                await client.blockContact(contact.id);
                props.onToast(`${contact.name} is blocked and their access is revoked.`);
                props.onClose();
              } catch (e) {
                fail(e);
              }
            }}
          >
            <Block /> Block and revoke access
          </button>
        )}
      </div>
    </Modal>
  );
}

function Toggle(props: { label: string; help: string; on: boolean; onChange: (on: boolean) => void }) {
  const help = useId();
  const label = useId();
  return (
    <button type="button" role="switch" aria-checked={props.on} aria-labelledby={label} aria-describedby={help} className="toggle" onClick={() => props.onChange(!props.on)}>
      <span>
        <b id={label}>{props.label}</b>
        <span id={help}>{props.help}</span>
      </span>
      <i aria-hidden="true" />
    </button>
  );
}

export function DisplayModal(props: { client: ObscuraClient; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; onClose: () => void }) {
  const { prefs, setPrefs } = props;
  const themes: [Prefs['theme'], string][] = [
    ['system', 'Match device'],
    ['darkroom', 'Darkroom'],
    ['daylight', 'Daylight'],
  ];
  return (
    <Modal title="Display" onClose={props.onClose}>
      <div className="preview c-yellow" aria-hidden="true">
        <div className="bubble-row in"><div className="bubble">Can you read this?</div></div>
        <div className="bubble-row out"><div className="bubble">Yes, easily</div></div>
      </div>
      <div className="sizer">
        <button onClick={() => setPrefs({ size: Math.max(0, prefs.size - 1) })} disabled={prefs.size === 0} aria-label="Smaller text">
          A
        </button>
        <div role="status">
          Text size: {SIZES[prefs.size].label}
          <span className="steps" aria-hidden="true">
            {SIZES.map((s, i) => (
              <i key={s.label} className={i <= prefs.size ? 'on' : ''} />
            ))}
          </span>
        </div>
        <button className="larger" onClick={() => setPrefs({ size: Math.min(SIZES.length - 1, prefs.size + 1) })} disabled={prefs.size === SIZES.length - 1} aria-label="Larger text">
          A
        </button>
      </div>
      <div className="themes" role="group" aria-label="Theme">
        {themes.map(([value, label]) => (
          <button key={value} className={`t-${value}`} aria-pressed={prefs.theme === value} onClick={() => setPrefs({ theme: value })}>
            {label}
          </button>
        ))}
      </div>
      <div>
        <Toggle label="Hide previews" help="The chat list shows names only" on={prefs.hidePreviews} onChange={(hidePreviews) => setPrefs({ hidePreviews })} />
        <Toggle label="Words for message status" help="Sent, delivered and read instead of ticks" on={prefs.statusWords} onChange={(statusWords) => setPrefs({ statusWords })} />
        <Toggle label="Reduce motion" help="No developing effect on new messages" on={prefs.reduceMotion} onChange={(reduceMotion) => setPrefs({ reduceMotion })} />
        <Toggle label="Plain colours" help="One colour for every chat" on={prefs.plainColours} onChange={(plainColours) => setPrefs({ plainColours })} />
      </div>
      <PresenceSection client={props.client} />
      <NotificationsSection client={props.client} />
      <AppSection />
    </Modal>
  );
}

function AppSection() {
  const install = useInstall();
  const [status, setStatus] = useState('');
  let body: ReactNode;
  if (isStandalone()) body = <p className="fine">Obscura is running as an installed app.</p>;
  else if (install.available)
    body = (
      <>
        <p className="fine">Opens like an app and starts without the network. Nothing decrypted is ever cached.</p>
        <button onClick={() => void install.install().then((ok) => setStatus(ok ? 'Installed.' : 'Not installed.'))}>Install Obscura</button>
      </>
    );
  else if (install.manual) body = <p className="fine">To install: open the Share menu, then choose Add to Home Screen.</p>;
  else body = <p className="fine">To install, use Install app or Add to Home Screen in your browser's menu.</p>;
  return (
    <section className="app-install" aria-labelledby="app-install-title">
      <h3 id="app-install-title">App</h3>
      {body}
      <p role="status" className="fine">
        {status}
      </p>
    </section>
  );
}

const NOTIFY_STATUS = {
  on: 'Notifications are on. They say only “New message”.',
  off: 'Notifications are off.',
  denied: 'Notifications are blocked for this site. Allow them in your browser settings, then try again.',
  unsupported: 'This browser cannot show notifications for Obscura.',
  error: 'Could not turn notifications on. Check your connection and try again.',
} as const;

function NotificationsSection(props: { client: ObscuraClient }) {
  const [on, setOn] = useState(() => notifyWanted() && notifySupported() && Notification.permission === 'granted');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const supported = notifySupported();
  return (
    <section className="app-install" aria-labelledby="notify-title">
      <h3 id="notify-title">Notifications</h3>
      {supported ? (
        <Toggle
          label="Notify me"
          help="Says only “New message”: never who wrote or what. Your phone's push service sees only that something arrived."
          on={on}
          onChange={async (want) => {
            if (busy) return;
            setBusy(true);
            const r = want ? await enableNotifications(props.client) : await disableNotifications(props.client);
            setOn(r === 'on');
            setStatus(NOTIFY_STATUS[r]);
            setBusy(false);
          }}
        />
      ) : (
        <p className="fine">
          {isAppleMobile() && !isStandalone()
            ? 'On iPhone and iPad, install Obscura first (Share, then Add to Home Screen), then turn notifications on here.'
            : NOTIFY_STATUS.unsupported}
        </p>
      )}
      <p role="status" className="fine">
        {status}
      </p>
    </section>
  );
}

function PresenceSection(props: { client: ObscuraClient }) {
  const [on, setOn] = useState(props.client.sharingPresence);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  return (
    <section className="app-install" aria-labelledby="presence-title">
      <h3 id="presence-title">Typing and online</h3>
      <Toggle
        label="Share typing and online status"
        help="Only with people who share theirs, so you see theirs too. Encrypted, and never stored by the server."
        on={on}
        onChange={async (want) => {
          if (busy) return;
          setBusy(true);
          try {
            await props.client.setPresenceSharing(want);
            setOn(want);
            setStatus(want ? 'Sharing typing and online status.' : 'Not sharing. Others no longer see when you are online or typing.');
          } catch {
            setStatus('Could not change this. Check your connection and try again.');
          }
          setBusy(false);
        }}
      />
      <p role="status" className="fine">
        {status}
      </p>
    </section>
  );
}
