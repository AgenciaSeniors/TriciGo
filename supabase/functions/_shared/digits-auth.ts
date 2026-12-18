// ============================================================
// TriciGo: the request signature of Digits Cloud (TG-37).
//
// Every request to Digits Cloud carries X-Public-Key and X-SecretHash, the Base64 HMAC-SHA256 of
// the exact body bytes keyed with the secret key (the empty string when there is no body). The
// secret never travels.
//
// Shared by _shared/digits.ts (the sender, which only _shared/sms.ts may import: a guard in
// sms.test.ts) and _shared/digits-balance.ts (the balance reader of check-digits-balance). It
// sends nothing and imports nothing, so vitest runs it as it is.
// ============================================================

/** Base64 of the HMAC-SHA256 of `body` (UTF-8) keyed with the secret key: the X-SecretHash header. */
export async function digitsSignature(secretKey: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  let bin = '';
  for (const b of mac) bin += String.fromCharCode(b);
  return btoa(bin);
}
