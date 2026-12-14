// Tokens for the store APIs, with node:crypto only.
// Apple: ES256, raw r||s signature (dsaEncoding ieee-p1363), iat 60 s in the past
// (a token "from the future" gets 401) and at most 20 minutes of life.
// Google: RS256 assertion exchanged at the service account's token_uri.
import { createPrivateKey, sign } from 'node:crypto';

const b64url = (value) => Buffer.from(value).toString('base64url');

function signJwt(header, claims, privateKeyPem) {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const key = createPrivateKey(privateKeyPem);
  if (header.alg === 'ES256') {
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('the App Store Connect key must be an EC P-256 key (.p8)');
    }
    return `${input}.${b64url(sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }))}`;
  }
  if (header.alg === 'RS256') {
    if (key.asymmetricKeyType !== 'rsa') throw new Error('the Google service account key must be RSA');
    return `${input}.${b64url(sign('sha256', Buffer.from(input), key))}`;
  }
  throw new Error(`unsupported alg ${header.alg}`);
}

export function appleToken({ keyId, issuerId, privateKeyPem, now = Date.now() }) {
  const iat = Math.floor(now / 1000) - 60;
  return signJwt(
    { alg: 'ES256', kid: keyId, typ: 'JWT' },
    { iss: issuerId, iat, exp: iat + 15 * 60, aud: 'appstoreconnect-v1' },
    privateKeyPem,
  );
}

export function googleAssertion({ clientEmail, privateKeyPem, tokenUri, now = Date.now() }) {
  const iat = Math.floor(now / 1000);
  return signJwt(
    { alg: 'RS256', typ: 'JWT' },
    { iss: clientEmail, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: tokenUri, iat, exp: iat + 3600 },
    privateKeyPem,
  );
}
