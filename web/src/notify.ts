import { fromB64, type ObscuraClient } from '@obscura/core';

/**
 * Notifications, off by default. When on, the server may send this browser an
 * empty push when something arrives; the service worker then shows "New message"
 * and nothing else (web/sw/sw.ts). Who wrote and what they wrote stay in the
 * encrypted vault, which is locked while the app is closed.
 */
const FLAG = 'obscura-notify';

export type NotifyResult = 'on' | 'off' | 'denied' | 'unsupported' | 'error';

export function notifySupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!navigator.serviceWorker.controller;
}

export function notifyWanted(): boolean {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
}

function setWanted(on: boolean) {
  try {
    if (on) localStorage.setItem(FLAG, '1');
    else localStorage.removeItem(FLAG);
  } catch {
    /* private mode */
  }
}

/** A subscription made for an earlier server key (the server was reset) must be replaced. */
export function sameKey(current: ArrayBuffer | null | undefined, serverKey: Uint8Array): boolean {
  if (!current) return false;
  const a = new Uint8Array(current);
  return a.length === serverKey.length && a.every((x, i) => x === serverKey[i]);
}

async function subscribe(client: ObscuraClient): Promise<void> {
  const key = fromB64(await client.api.pushKey());
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
  await client.api.setPush(sub.endpoint);
}

export async function enableNotifications(client: ObscuraClient): Promise<NotifyResult> {
  if (!notifySupported()) return 'unsupported';
  if ((await Notification.requestPermission()) !== 'granted') return 'denied';
  try {
    await subscribe(client);
    setWanted(true);
    return 'on';
  } catch {
    return 'error';
  }
}

export async function disableNotifications(client: ObscuraClient): Promise<NotifyResult> {
  setWanted(false);
  try {
    await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription().then((s) => s?.unsubscribe());
  } catch {
    /* already gone */
  }
  await client.api.deletePush().catch(() => undefined);
  return 'off';
}

/** On every connection: the server may have been reset and forgotten us, or changed its key. */
export async function syncNotifications(client: ObscuraClient): Promise<void> {
  if (!notifyWanted() || !notifySupported() || Notification.permission !== 'granted') return;
  await subscribe(client).catch(() => undefined);
}
