import { useEffect, useState } from 'react';

/**
 * Installing Obscura as an app, and the offline shell.
 *
 * The page runs under Trusted Types with no policies allowed except this one,
 * which can produce exactly one script URL: the service worker.
 */
export const SW_URL = '/sw.js';

interface TrustedTypesLike {
  createPolicy(name: string, rules: { createScriptURL: (url: string) => string }): { createScriptURL(url: string): unknown };
}

export function swScriptUrl(url: string): string {
  if (url !== SW_URL) throw new TypeError('only the Obscura service worker may be loaded');
  return url;
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const tt = (window as unknown as { trustedTypes?: TrustedTypesLike }).trustedTypes;
  let url: unknown = SW_URL;
  try {
    if (tt) url = tt.createPolicy('obscura-sw', { createScriptURL: swScriptUrl }).createScriptURL(SW_URL);
  } catch {
    return; // an older server's CSP allows no policy: run without the offline shell
  }
  navigator.serviceWorker.register(url as string, { scope: '/' }).catch(() => undefined);
}

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// The browser offers installation once, often before React has rendered: catch it at load.
let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own, quieter prompt
    deferred = e as InstallEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

const DISMISSED = 'obscura-install-dismissed';

export function isStandalone(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** iPhone and iPad have no install prompt: people add the app from the Share menu. */
export function isAppleMobile(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export interface Install {
  /** The browser can install the app now. */
  available: boolean;
  /** Show the banner: installable, not running as an app, not turned down before. */
  suggest: boolean;
  /** Needs the Share menu instead (iPhone, iPad). */
  manual: boolean;
  install(): Promise<boolean>;
  dismiss(): void;
}

export function useInstall(): Install {
  const [, render] = useState(0);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISSED) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const l = () => render((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  const standalone = isStandalone();
  return {
    available: !!deferred && !standalone,
    suggest: !!deferred && !standalone && !dismissed,
    manual: !deferred && !standalone && isAppleMobile(),
    async install() {
      const e = deferred;
      if (!e) return false;
      deferred = null;
      await e.prompt();
      const { outcome } = await e.userChoice;
      notify();
      return outcome === 'accepted';
    },
    dismiss() {
      try {
        localStorage.setItem(DISMISSED, '1');
      } catch {
        /* private mode: hidden until the tab closes */
      }
      setDismissed(true);
    },
  };
}
