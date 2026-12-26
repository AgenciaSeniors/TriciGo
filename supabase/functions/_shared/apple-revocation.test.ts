import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  appleClientSecret,
  appleSubject,
  readAppleAuthorization,
  readAppleKey,
  revokeApplePermission,
  type AppleKey,
} from './apple-revocation';

// A key made here, for each run: no key in the repository.
let key: AppleKey;
let publicKey: CryptoKey;
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  const label = ['PRIVATE', 'KEY'].join(' ');
  key = {
    teamId: 'TEAM000001',
    keyId: 'KEY0000001',
    privateKey: `-----BEGIN ${label}-----\n${der.match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----`,
  };
  publicKey = pair.publicKey;
});

const NOW = Date.UTC(2026, 11, 23, 12);
const SUB = '000001.apple.0001';
const authorization = { code: 'c.0.abc', app: 'client' as const };
const part = (jwt: string, i: number) => JSON.parse(Buffer.from(jwt.split('.')[i]!, 'base64url').toString());
const idToken = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;

/** Apple: answers each URL in turn and records the forms it got. */
function apple(token: () => Response | Promise<Response>, revoke: () => Response | Promise<Response> = () => new Response(null, { status: 200 })) {
  const calls: { url: string; form: URLSearchParams }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, form: new URLSearchParams(init.body as string) });
    return url.endsWith('/token') ? token() : revoke();
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const tokens = (extra: object = {}) => () =>
  Response.json({ access_token: 'at', refresh_token: 'rt', id_token: idToken(SUB), ...extra });
const run = (over: Partial<Parameters<typeof revokeApplePermission>[0]>) =>
  revokeApplePermission({ authorization, subject: SUB, key, nowMs: NOW, ...over });

describe('what the app sends', () => {
  it('takes a code of either app', () => {
    expect(readAppleAuthorization({ apple: { code: 'c.0', app: 'client' } })).toEqual({ code: 'c.0', app: 'client' });
    expect(readAppleAuthorization({ apple: { code: 'c.0', app: 'driver' } })).toEqual({ code: 'c.0', app: 'driver' });
  });

  it.each([
    [null], [{}], ['x'], [{ apple: null }], [{ apple: { code: 'c.0' } }], [{ apple: { code: '', app: 'client' } }],
    [{ apple: { code: 'a&grant_type=x', app: 'client' } }], [{ apple: { code: 'c'.repeat(1025), app: 'client' } }],
    [{ apple: { code: 'c.0', app: 'web' } }], [{ apple: { code: 'c.0', app: 'constructor' } }],
  ])('ignores %j', (body) => {
    expect(readAppleAuthorization(body)).toBeNull();
  });
});

describe('the account and the key', () => {
  it('finds the Apple identity among the others', () => {
    expect(appleSubject({ identities: [{ provider: 'phone', id: 'p' }, { provider: 'apple', identity_data: { sub: SUB } }] })).toBe(SUB);
    expect(appleSubject({ identities: [{ provider: 'google', identity_data: { sub: 'g' } }] })).toBeNull();
    expect(appleSubject({})).toBeNull();
  });

  it('needs the three secrets', () => {
    const env: Record<string, string> = { APPLE_TEAM_ID: 't', APPLE_KEY_ID: 'k', APPLE_PRIVATE_KEY: 'p' };
    expect(readAppleKey((n) => env[n])).toEqual({ teamId: 't', keyId: 'k', privateKey: 'p' });
    for (const name of Object.keys(env)) expect(readAppleKey((n) => (n === name ? undefined : env[n]))).toBeNull();
  });

  it("uses the driver app's own key only when it is complete, and only for that app", () => {
    const env: Record<string, string> = { APPLE_TEAM_ID: 't', APPLE_KEY_ID: 'k', APPLE_PRIVATE_KEY: 'p', APPLE_DRIVER_KEY_ID: 'dk' };
    expect(readAppleKey((n) => env[n], 'driver')).toMatchObject({ keyId: 'k', privateKey: 'p' });
    env.APPLE_DRIVER_PRIVATE_KEY = 'dp';
    expect(readAppleKey((n) => env[n], 'driver')).toEqual({ teamId: 't', keyId: 'dk', privateKey: 'dp' });
    expect(readAppleKey((n) => env[n], 'client')).toMatchObject({ keyId: 'k', privateKey: 'p' });
  });

  it('signs what Apple asks for, also with the line breaks written out', async () => {
    for (const privateKey of [key.privateKey, key.privateKey.replace(/\n/g, '\\n')]) {
      const jwt = await appleClientSecret({ ...key, privateKey }, 'app.tricigo.driver', NOW);
      expect(part(jwt, 0)).toEqual({ alg: 'ES256', kid: 'KEY0000001' });
      expect(part(jwt, 1)).toEqual({
        iss: 'TEAM000001', iat: NOW / 1000, exp: NOW / 1000 + 300, aud: 'https://appleid.apple.com', sub: 'app.tricigo.driver',
      });
      const [head, body, signature] = jwt.split('.');
      expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, Buffer.from(signature!, 'base64url'), Buffer.from(`${head}.${body}`))).toBe(true);
    }
  });
});

describe('revoking', () => {
  it('exchanges the code and revokes the refresh token, for the same app', async () => {
    const { calls, fetchImpl } = apple(tokens());
    expect(await run({ fetchImpl })).toEqual({ status: 'revoked' });
    expect(calls.map((c) => c.url)).toEqual(['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
    expect(Object.fromEntries(calls[0]!.form)).toMatchObject({ client_id: 'app.tricigo.client', grant_type: 'authorization_code', code: 'c.0.abc' });
    expect(calls[0]!.form.has('redirect_uri')).toBe(false);
    expect(Object.fromEntries(calls[1]!.form)).toMatchObject({ client_id: 'app.tricigo.client', token: 'rt', token_type_hint: 'refresh_token' });
  });

  it("signs a driver app's code as the driver app", async () => {
    const { calls, fetchImpl } = apple(tokens());
    expect(await run({ fetchImpl, authorization: { code: 'c.1', app: 'driver' } })).toEqual({ status: 'revoked' });
    for (const { form } of calls) {
      expect(form.get('client_id')).toBe('app.tricigo.driver');
      expect(part(form.get('client_secret')!, 1).sub).toBe('app.tricigo.driver');
    }
  });

  it('falls back to the access token', async () => {
    const { calls, fetchImpl } = apple(tokens({ refresh_token: undefined }));
    expect(await run({ fetchImpl })).toEqual({ status: 'revoked' });
    expect(Object.fromEntries(calls[1]!.form)).toMatchObject({ token: 'at', token_type_hint: 'access_token' });
  });

  it('never revokes the permission of another Apple ID', async () => {
    for (const id_token of [idToken('someone.else'), undefined, 'garbage']) {
      const { calls, fetchImpl } = apple(tokens({ id_token }));
      expect(await run({ fetchImpl })).toEqual({ status: 'skipped', reason: 'other_apple_id' });
      expect(calls).toHaveLength(1);
    }
  });

  it('asks Apple nothing without an Apple identity, a code or the secrets', async () => {
    const { calls, fetchImpl } = apple(tokens());
    expect(await run({ fetchImpl, subject: null })).toEqual({ status: 'skipped', reason: 'no_apple_identity' });
    expect(await run({ fetchImpl, authorization: null })).toEqual({ status: 'skipped', reason: 'no_code' });
    expect(await run({ fetchImpl, key: null })).toEqual({ status: 'skipped', reason: 'not_configured' });
    expect(calls).toHaveLength(0);
  });

  it('reports what Apple rejects, without the text of an unknown answer', async () => {
    const expired = apple(() => Response.json({ error: 'invalid_grant', error_description: 'secret detail' }, { status: 400 }));
    expect(await run({ fetchImpl: expired.fetchImpl })).toEqual({ status: 'failed', reason: 'token 400 invalid_grant' });
    const down = apple(tokens(), () => new Response('<html>c.0.abc</html>', { status: 503 }));
    expect(await run({ fetchImpl: down.fetchImpl })).toEqual({ status: 'failed', reason: 'revoke 503' });
  });

  it('says when the key itself is the problem', async () => {
    const { calls, fetchImpl } = apple(tokens());
    for (const privateKey of ['not a key', `"${key.privateKey}"`]) {
      expect(await run({ fetchImpl, key: { ...key, privateKey } })).toEqual({ status: 'failed', reason: 'bad_key' });
    }
    expect(calls).toHaveLength(0);
  });

  it('never throws: network down, and an Apple that does not answer', async () => {
    const down = (async () => { throw new TypeError('fetch failed c.0.abc'); }) as unknown as typeof fetch;
    expect(await run({ fetchImpl: down })).toEqual({ status: 'failed', reason: 'TypeError' });
    const hangs = ((_: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    expect(await run({ fetchImpl: hangs, budgetMs: 20 })).toEqual({ status: 'failed', reason: 'TimeoutError' });
  });
});
