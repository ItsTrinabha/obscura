import { useCallback, useEffect, useRef, useState } from 'react';
import { ObscuraClient } from '@obscura/core';
import { IdbKV } from './idb';
import { Welcome } from './components/Welcome';
import { Messenger } from './components/Messenger';
import { KeyReveal } from './components/KeyReveal';
import { usePrefs } from './prefs';

const kv = new IdbKV();
const AUTO_LOCK_MS = 10 * 60_000;

function readInviteFromHash(): string | null {
  return location.hash.startsWith('#/invite/') ? location.href : null;
}

export function App() {
  const [client, setClient] = useState<ObscuraClient | null>(null);
  const [hasAccount, setHasAccount] = useState<boolean | null>(null);
  const [pendingInvite, setPendingInvite] = useState<string | null>(readInviteFromHash);
  const [reveal, setReveal] = useState(false);
  const [startWithInvite, setStartWithInvite] = useState(false);
  const [prefs, setPrefs] = usePrefs();
  const [notice, setNotice] = useState<string | null>(null);
  const lastActivity = useRef(Date.now());

  useEffect(() => {
    ObscuraClient.hasAccount(kv).then(setHasAccount);
    const onHash = () => {
      const inv = readInviteFromHash();
      if (inv) setPendingInvite(inv);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // The invite secret lives only in the fragment; clear it from the address bar once captured.
  useEffect(() => {
    if (pendingInvite && location.hash) history.replaceState(null, '', location.pathname);
  }, [pendingInvite]);

  const lock = useCallback(() => {
    setReveal(false);
    setStartWithInvite(false);
    setClient((c) => {
      c?.lock();
      return null;
    });
  }, []);

  // Only one tab may run an account at a time; the engine tells us when another one has taken over.
  useEffect(() => {
    if (!client) return;
    return client.on((e) => {
      if (e.type !== 'taken-over') return;
      setNotice('Obscura was opened in another tab, so this one locked. Unlock here to switch back.');
      lock();
    });
  }, [client, lock]);

  // Online status (when shared) follows whether the app is on screen.
  useEffect(() => {
    if (!client) return;
    const update = () => client.setActive(document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [client]);

  // Auto-lock after inactivity: keys are wiped from memory, the vault needs the passphrase again.
  useEffect(() => {
    if (!client) return;
    const bump = () => (lastActivity.current = Date.now());
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(() => {
      if (Date.now() - lastActivity.current > AUTO_LOCK_MS) lock();
    }, 15_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(t);
    };
  }, [client, lock]);

  if (hasAccount === null) return <div className="splash" />;

  if (!client) {
    return (
      <Welcome
        kv={kv}
        hasAccount={hasAccount}
        notice={notice}
        invitePending={!!pendingInvite}
        onReady={(c, isNew) => {
          lastActivity.current = Date.now();
          setHasAccount(true);
          setNotice(null);
          setReveal(isNew);
          setClient(c);
        }}
        onErased={() => setHasAccount(false)}
      />
    );
  }

  if (reveal) {
    return (
      <KeyReveal
        accountId={client.accountId}
        invitePending={!!pendingInvite}
        onInvite={() => {
          setStartWithInvite(true);
          setReveal(false);
        }}
        onContinue={() => setReveal(false)}
      />
    );
  }

  return (
    <Messenger
      client={client}
      prefs={prefs}
      setPrefs={setPrefs}
      startWithInvite={startWithInvite}
      pendingInvite={pendingInvite}
      clearInvite={() => setPendingInvite(null)}
      onLock={lock}
      onDestroyed={() => {
        setClient(null);
        setHasAccount(false);
      }}
    />
  );
}
