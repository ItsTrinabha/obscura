import { FormEvent, useState } from 'react';
import { KV, ObscuraClient } from '@obscura/core';
import { Shutter } from './Icons';
import { KeyPattern, Perforations } from './KeyPattern';

// Decoration only: made-up IDs, one per colour.
const SAMPLES = ['qm3xhtzbka', 'b7rwkcpeyb', 'xf2nqjvsdc', 'kt5gzmaoud', 'hv4lsybrpe', 'zc6eijqwnf'];

const WAKING = 'If the server was asleep, this can take up to a minute.';

function strength(p: string): { score: number; label: string } {
  let s = 0;
  if (p.length >= 10) s++;
  if (p.length >= 14) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p)) s++;
  if (/[^A-Za-z0-9]/.test(p) || p.split(/\s+/).length >= 4) s++;
  return { score: s, label: ['Very weak', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'][s] };
}

export function Welcome(props: { kv: KV; hasAccount: boolean; invitePending: boolean; notice: string | null; onReady: (c: ObscuraClient, isNew: boolean) => void; onErased: () => void }) {
  const [name, setName] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const st = strength(pass);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (pass.length < 10) return setError('Use at least 10 characters. A few random words work well.');
    if (pass !== pass2) return setError('The passphrases do not match.');
    try {
      setBusy(`Making your keys. ${WAKING}`);
      const c = await ObscuraClient.create({ kv: props.kv, server: location.origin, name, passphrase: pass });
      await c.connect();
      props.onReady(c, true);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      setBusy(`Unlocking. ${WAKING}`);
      const c = await ObscuraClient.unlock({ kv: props.kv, passphrase: pass });
      await c.connect();
      props.onReady(c, false);
    } catch (err) {
      setError((err as Error).message === 'wrong passphrase' ? 'Wrong passphrase.' : (err as Error).message);
      setBusy(null);
    }
  }

  async function erase() {
    if (!confirm('Erase the encrypted vault on this device? Without your passphrase this cannot be recovered.')) return;
    await props.kv.clear();
    props.onErased();
  }

  return (
    <main className="welcome">
      <div className="sample-strip" aria-hidden="true">
        <Perforations />
        <div>
          {Array.from({ length: 36 }, (_, i) => (
            <KeyPattern key={i} id={SAMPLES[i % SAMPLES.length]} lit />
          ))}
        </div>
        <Perforations />
      </div>
      <div className="welcome-body">
        <h1 className="wordmark">Obscura</h1>

        {props.hasAccount ? (
          <form onSubmit={unlock}>
            {props.notice && <p className="notice" role="status">{props.notice}</p>}
            <p className="lead">Locked. Enter your passphrase to open your chats on this device.</p>
            <label className="field">
              Passphrase
              <input type="password" autoFocus autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary big" disabled={!!busy || !pass}>
              Unlock
            </button>
            <button type="button" className="link danger" onClick={erase}>
              Forgot it? Erase this device
            </button>
          </form>
        ) : (
          <form onSubmit={create}>
            <p className="lead">Messages only the two of you can read. No phone number, no email.</p>
            {props.invitePending && <p className="notice">Create an account to open the invite you received.</p>}
            <label className="field">
              Your name
              <input maxLength={64} autoComplete="nickname" aria-describedby="name-help" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <p className="fine" id="name-help">Only your contacts see this.</p>
            <label className="field">
              Passphrase
              <input type="password" autoComplete="new-password" aria-describedby="pass-help" value={pass} onChange={(e) => setPass(e.target.value)} />
            </label>
            {pass && (
              <div className={`meter s${st.score}`} role="status">
                <span />
                {st.label}
              </div>
            )}
            <p className="fine" id="pass-help">
              Use 4 or 5 random words and write them down. Nobody can reset this, not even us. If you forget it, the chats
              on this device are gone.
            </p>
            <label className="field">
              Passphrase again
              <input type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary big" disabled={!!busy || !name.trim()}>
              <Shutter /> Create my key
            </button>
          </form>
        )}
        {busy && <p className="busy" role="status">{busy}</p>}
      </div>
    </main>
  );
}
