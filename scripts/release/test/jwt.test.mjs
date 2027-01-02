import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { appleToken, googleAssertion } from '../lib/jwt.mjs';

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const NOW = Date.UTC(2026, 10, 22, 12, 0, 0);

test('appleToken is ES256 with kid, iat 60 s back and a raw r||s signature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const token = appleToken({ keyId: 'KEY123', issuerId: 'ISS-1', privateKeyPem: pem, now: NOW });
  const [h, c, s] = token.split('.');
  assert.deepEqual(decode(h), { alg: 'ES256', kid: 'KEY123', typ: 'JWT' });
  const claims = decode(c);
  assert.equal(claims.iss, 'ISS-1');
  assert.equal(claims.aud, 'appstoreconnect-v1');
  assert.equal(claims.iat, NOW / 1000 - 60);
  assert.ok(claims.exp - claims.iat <= 20 * 60, 'Apple rejects tokens that live more than 20 minutes');
  const sig = Buffer.from(s, 'base64url');
  assert.equal(sig.length, 64);
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig));
});

test('googleAssertion is RS256 with the androidpublisher scope and the token_uri as audience', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = googleAssertion({ clientEmail: 'ci@x.iam.gserviceaccount.com', privateKeyPem: pem, tokenUri: 'https://oauth2.googleapis.com/token', now: NOW });
  const [h, c, s] = jwt.split('.');
  assert.deepEqual(decode(h), { alg: 'RS256', typ: 'JWT' });
  const claims = decode(c);
  assert.equal(claims.iss, 'ci@x.iam.gserviceaccount.com');
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/androidpublisher');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url')));
});

test('appleToken rejects a key that is not EC', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.throws(() => appleToken({ keyId: 'K', issuerId: 'I', privateKeyPem: pem, now: NOW }), /EC P-256/);
});
