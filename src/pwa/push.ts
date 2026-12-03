/**
 * Browser half of Web Push: permission, subscription, and the hand-off to the server.
 *
 * The server never sees the browser's private key — it receives only the endpoint and
 * the two public values it needs to encrypt a message that only this browser can read.
 */
import {
  deletePushSubscription,
  fetchPushConfig,
  savePushSubscription,
} from '../data/cloudAccount';

export type PushState = 'unsupported' | 'unconfigured' | 'default' | 'denied' | 'subscribed';

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.ready);
}

export async function getPushState(): Promise<PushState> {
  if (!supported()) return 'unsupported';
  const config = await fetchPushConfig().catch(() => null);
  if (!config?.configured) return 'unconfigured';

  if (Notification.permission === 'denied') return 'denied';

  const reg = await registration();
  const existing = await reg?.pushManager.getSubscription();
  return existing ? 'subscribed' : 'default';
}

/** Requests permission and registers this device. Returns the resulting state. */
export async function enablePush(): Promise<PushState> {
  if (!supported()) return 'unsupported';

  const config = await fetchPushConfig();
  if (!config.configured || !config.publicKey) return 'unconfigured';

  // Must be called from a user gesture; the caller wires this to a click.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'default';

  const reg = await registration();
  if (!reg) return 'unsupported';

  const subscription =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBytes(config.publicKey),
    }));

  const json = subscription.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return 'default';

  await savePushSubscription({
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
  });
  return 'subscribed';
}

export async function disablePush(): Promise<PushState> {
  if (!supported()) return 'unsupported';
  const reg = await registration();
  const existing = await reg?.pushManager.getSubscription();
  if (existing) {
    await deletePushSubscription(existing.endpoint).catch(() => {});
    await existing.unsubscribe().catch(() => {});
  }
  return 'default';
}

/** Used by tests and debugging: the shape the server expects from a subscription. */
export function subscriptionPayload(subscription: PushSubscription): {
  endpoint: string;
  p256dh: string;
  auth: string;
} | null {
  const json = subscription.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return null;
  return { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth };
}

export { bytesToBase64Url };
