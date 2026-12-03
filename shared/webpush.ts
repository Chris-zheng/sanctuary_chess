// Web Push for the Worker runtime.
//
// `web-push` is Node-only (it pulls in crypto streams), so the two pieces a push needs
// are implemented here on WebCrypto directly:
//
//   * VAPID (RFC 8292): an ES256 JWT proving the sender owns the key pair.
//   * Payload encryption (RFC 8291, aes128gcm): ECDH with the subscription's P-256 key,
//     HKDF to a content-encryption key and nonce, AES-128-GCM over the body.
//
// Everything is pure functions plus a `fetch`, so it can be unit tested without a push
// service.

export interface PushSubscriptionRecord {
  endpoint: string;
  /** Base64url, uncompressed P-256 public key (65 bytes) from PushSubscription. */
  p256dh: string;
  /** Base64url, 16-byte auth secret from PushSubscription. */
  auth: string;
}

export interface VapidKeys {
  /** Base64url, uncompressed P-256 public key. */
  publicKey: string;
  /** Base64url, 32-byte private scalar. */
  privateKey: string;
  /** `mailto:` or https: contact, required by the spec. */
  subject: string;
}

export interface PushSendResult {
  ok: boolean;
  status: number;
  /** True when the push service says the subscription is gone and should be deleted. */
  gone: boolean;
}

const encoder = new TextEncoder();

export function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function hkdf(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  lengthBytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: toArrayBuffer(salt), info: toArrayBuffer(info) },
    key,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

/** ES256 JWT for the `Authorization: vapid` header. */
export async function createVapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  nowMs: number,
): Promise<string> {
  const audience = new URL(endpoint).origin;
  const header = bytesToBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToBase64Url(
    encoder.encode(
      JSON.stringify({
        aud: audience,
        // The spec allows up to 24h; shorter means a leaked token expires sooner.
        exp: Math.floor(nowMs / 1000) + 12 * 60 * 60,
        sub: keys.subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;

  const publicBytes = base64UrlToBytes(keys.publicKey);
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: bytesToBase64Url(publicBytes.subarray(1, 33)),
    y: bytesToBase64Url(publicBytes.subarray(33, 65)),
    d: keys.privateKey,
  };
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    encoder.encode(signingInput),
  );

  // WebCrypto already returns r||s for P-256, which is exactly the JWS ES256 format.
  return `vapid t=${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}, k=${keys.publicKey}`;
}

/**
 * Encrypts a payload for one subscription (RFC 8291, aes128gcm).
 *
 * Layout of the body: salt(16) | record size(4, big endian) | key id length(1) |
 * key id(65, the ephemeral public key) | ciphertext+tag. The header is also the AAD,
 * which is what binds the ciphertext to the key material.
 */
export async function encryptPushPayload(
  subscription: PushSubscriptionRecord,
  payload: Uint8Array,
): Promise<Uint8Array> {
  const userAgentPublic = base64UrlToBytes(subscription.p256dh);
  const authSecret = base64UrlToBytes(subscription.auth);

  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const ephemeralPublic = new Uint8Array(
    await crypto.subtle.exportKey('raw', ephemeral.publicKey),
  );

  const userAgentKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(userAgentPublic),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: userAgentKey }, ephemeral.privateKey, 256),
  );

  // RFC 8291 §3.3: the auth secret is the salt for this first extract.
  const keyInfo = new Uint8Array([
    ...encoder.encode('WebPush: info\u0000'),
    ...userAgentPublic,
    ...ephemeralPublic,
  ]);
  const prk = await hkdf(sharedSecret, authSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(prk, salt, encoder.encode('Content-Encoding: aes128gcm\u0000'), 16);
  const nonce = await hkdf(prk, salt, encoder.encode('Content-Encoding: nonce\u0000'), 12);

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  const header = new Uint8Array([
    ...salt,
    ...recordSize,
    ephemeralPublic.length,
    ...ephemeralPublic,
  ]);

  // 0x02 marks the last (and here only) record.
  const plaintext = new Uint8Array([...payload, 0x02]);

  const aesKey = await crypto.subtle.importKey('raw', toArrayBuffer(cek), 'AES-GCM', false, [
    'encrypt',
  ]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), additionalData: toArrayBuffer(header) },
      aesKey,
      toArrayBuffer(plaintext),
    ),
  );

  return new Uint8Array([...header, ...ciphertext]);
}

export async function sendWebPush(
  fetchImpl: typeof fetch,
  subscription: PushSubscriptionRecord,
  payload: unknown,
  keys: VapidKeys,
  nowMs = Date.now(),
): Promise<PushSendResult> {
  const body = await encryptPushPayload(subscription, encoder.encode(JSON.stringify(payload)));
  const authorization = await createVapidAuthorization(subscription.endpoint, keys, nowMs);

  const response = await fetchImpl(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    // ArrayBuffer, not Uint8Array: the DOM typings reject a possibly-shared buffer.
    body: toArrayBuffer(body),
  });

  // 404/410 is the push service telling us the subscription is dead.
  return {
    ok: response.ok,
    status: response.status,
    gone: response.status === 404 || response.status === 410,
  };
}
