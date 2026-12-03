// Web Push has two failure modes that only show up against a real push service: a
// mangled ciphertext (the service accepts it, the browser silently drops it) and a bad
// VAPID JWT (the service returns 401). Both are testable here without a network.
import assert from 'node:assert/strict';
import test from 'node:test';

const {
  base64UrlToBytes,
  bytesToBase64Url,
  createVapidAuthorization,
  encryptPushPayload,
  sendWebPush,
} = await import('../shared/webpush.ts');

const toBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', toBuffer(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: toBuffer(salt), info: toBuffer(info) },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

test('base64url round-trips arbitrary bytes', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(base64UrlToBytes(bytesToBase64Url(bytes)), bytes);
  assert.ok(!bytesToBase64Url(bytes).includes('='), 'no padding');
});

test('a payload encrypted for a subscription decrypts with that subscription key', async () => {
  // Stand-in for the browser's own key pair.
  const browserKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const browserPublic = new Uint8Array(await crypto.subtle.exportKey('raw', browserKeys.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  const subscription = {
    endpoint: 'https://push.example.test/sub',
    p256dh: bytesToBase64Url(browserPublic),
    auth: bytesToBase64Url(authSecret),
  };

  const message = { title: '周报', body: '本周报告已生成' };
  const body = await encryptPushPayload(subscription, new TextEncoder().encode(JSON.stringify(message)));

  // Header layout: salt | rs | idlen | id
  assert.equal(body.length > 16 + 4 + 1 + 65, true, 'body has a header and ciphertext');
  assert.equal(body[20], 65, 'key id is an uncompressed P-256 point');

  const salt = body.subarray(0, 16);
  const recordSize = new DataView(toBuffer(body.subarray(16, 20))).getUint32(0);
  assert.equal(recordSize, 4096);
  const keyId = body.subarray(21, 86);
  const header = body.subarray(0, 86);

  const ephemeralKey = await crypto.subtle.importKey(
    'raw',
    toBuffer(keyId),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemeralKey }, browserKeys.privateKey, 256),
  );

  // RFC 8291 §3.3/3.4 with the real key material.
  const keyInfo = new Uint8Array([
    ...new TextEncoder().encode('WebPush: info\u0000'),
    ...browserPublic,
    ...keyId,
  ]);
  const prk = await hkdf(shared, authSecret, keyInfo, 32);
  const cek = await hkdf(prk, salt, new TextEncoder().encode('Content-Encoding: aes128gcm\u0000'), 16);
  const nonce = await hkdf(prk, salt, new TextEncoder().encode('Content-Encoding: nonce\u0000'), 12);

  const aesKey = await crypto.subtle.importKey('raw', toBuffer(cek), 'AES-GCM', false, ['decrypt']);
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toBuffer(nonce), additionalData: toBuffer(header) },
      aesKey,
      toBuffer(body.subarray(86)),
    ),
  );

  assert.equal(plaintext.at(-1), 2, 'last-record delimiter');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(plaintext.subarray(0, -1))), message);
});

test('the VAPID JWT is a valid ES256 signature over the expected claims', async () => {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const raw = (await crypto.subtle.exportKey('jwk', keys.privateKey));
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));

  const header = `vapid t=`;
  const authorization = await createVapidAuthorization(
    'https://push.example.test/send/abc',
    {
      publicKey: bytesToBase64Url(publicRaw),
      privateKey: raw.d,
      subject: 'mailto:test@example.test',
    },
    Date.UTC(2026, 0, 1),
  );

  assert.ok(authorization.startsWith(header), 'uses the vapid scheme');
  const [, jwt] = authorization.match(/t=([^,]+),/) ?? [];
  const [, , signature] = jwt.split('.');

  const verifyKey = await crypto.subtle.importKey(
    'raw',
    toBuffer(publicRaw),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    toBuffer(base64UrlToBytes(signature)),
    new TextEncoder().encode(jwt.split('.').slice(0, 2).join('.')),
  );
  assert.equal(valid, true, 'signature verifies against the advertised public key');

  const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(jwt.split('.')[1])));
  assert.equal(claims.aud, 'https://push.example.test');
  assert.equal(claims.sub, 'mailto:test@example.test');
  assert.ok(claims.exp > Date.UTC(2026, 0, 1) / 1000, 'expiry is in the future');
});

test('a dead subscription is reported as gone so it can be deleted', async () => {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const browserPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const vapidJwk = await crypto.subtle.exportKey('jwk', vapid.privateKey);
  const vapidPublic = new Uint8Array(await crypto.subtle.exportKey('raw', vapid.publicKey));

  const result = await sendWebPush(
    async () => new Response('', { status: 410 }),
    {
      endpoint: 'https://push.example.test/gone',
      p256dh: bytesToBase64Url(browserPublic),
      auth: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    },
    { title: 'x' },
    {
      publicKey: bytesToBase64Url(vapidPublic),
      privateKey: vapidJwk.d,
      subject: 'mailto:test@example.test',
    },
  );

  assert.deepEqual(result, { ok: false, status: 410, gone: true });
});
