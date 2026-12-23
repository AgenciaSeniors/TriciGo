// ============================================================
// Account deletion — tells Apple to drop TriciGo's permission.
//
// Apple asks apps with Sign in with Apple to revoke the person's tokens when
// the account is deleted (TN3194). TriciGo never stored those tokens, and does
// not start now: on an iPhone the app opens Apple's sheet right before the
// deletion and sends the authorization code (single use, five minutes). This
// module exchanges it for a refresh token, revokes that token and forgets it.
//
// Best effort, after the account is gone: Apple being down, a missing secret or
// a code of another Apple ID never bring back or block a deletion. It never
// throws and never waits more than APPLE_BUDGET_MS in total.
//
// Never logged: the code, the tokens, the key or the Apple user id.
//
// Secrets (the key is the one of the Supabase Apple provider, see
// docs/APPLE_ACTIVATION_RUNBOOK.md): APPLE_TEAM_ID, APPLE_KEY_ID and
// APPLE_PRIVATE_KEY (the text of the .p8). Without them it only logs. Apple ties
// a key to one primary App ID and does not say whether it signs for another: a
// key of the driver app goes in APPLE_DRIVER_KEY_ID and APPLE_DRIVER_PRIVATE_KEY.
//
// Pure module: no remote imports, no Deno, so packages/api's vitest runs it.
// ============================================================

const TOKEN_URL = 'https://appleid.apple.com/auth/token';
const REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const AUDIENCE = 'https://appleid.apple.com';
/** The client secret lives as long as the two calls need, not Apple's six months. */
const SECRET_TTL_S = 300;
/**
 * Both calls together. Short: the account is already gone and the phone is
 * waiting, and a connection lost here would read as "could not delete".
 */
export const APPLE_BUDGET_MS = 4_000;

/** A code from an app's own sheet belongs to that app's bundle ID. */
const CLIENT_IDS = {
  client: 'app.tricigo.client',
  driver: 'app.tricigo.driver',
} as const;

export interface AppleAuthorization {
  code: string;
  app: keyof typeof CLIENT_IDS;
}

export interface AppleKey {
  teamId: string;
  keyId: string;
  privateKey: string;
}

export type AppleRevocation =
  | { status: 'revoked' }
  | { status: 'skipped' | 'failed'; reason: string };

/** `{ apple: { code, app } }` from the request body, or null for anything else. */
export function readAppleAuthorization(body: unknown): AppleAuthorization | null {
  const apple = (body as { apple?: { code?: unknown; app?: unknown } } | null)?.apple;
  if (!apple || typeof apple.code !== 'string' || typeof apple.app !== 'string') return null;
  if (!/^[\w.-]{1,1024}$/.test(apple.code)) return null;
  if (apple.app !== 'client' && apple.app !== 'driver') return null;
  return { code: apple.code, app: apple.app };
}

export function readAppleKey(
  env: (name: string) => string | undefined,
  app: AppleAuthorization['app'] = 'client',
): AppleKey | null {
  const teamId = env('APPLE_TEAM_ID')?.trim();
  // The driver's own key counts only when both halves are there.
  const own = app === 'driver' && env('APPLE_DRIVER_KEY_ID')?.trim() && env('APPLE_DRIVER_PRIVATE_KEY')?.trim();
  const prefix = own ? 'APPLE_DRIVER' : 'APPLE';
  const keyId = env(`${prefix}_KEY_ID`)?.trim();
  const privateKey = env(`${prefix}_PRIVATE_KEY`)?.trim();
  return teamId && keyId && privateKey ? { teamId, keyId, privateKey } : null;
}

/** Apple's id for this person, from the identities GoTrue returns with the user. */
export function appleSubject(user: unknown): string | null {
  const identities = (user as { identities?: unknown } | null)?.identities;
  if (!Array.isArray(identities)) return null;
  const apple = identities.find((i) => i?.provider === 'apple');
  const sub = apple?.identity_data?.sub ?? apple?.id;
  return typeof sub === 'string' && sub ? sub : null;
}

function base64Url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function appleClientSecret(key: AppleKey, clientId: string, nowMs: number): Promise<string> {
  // The secret can arrive with its line breaks, or with "\n" written out.
  const pem = key.privateKey.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const signer = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(nowMs / 1000);
  const encode = (value: unknown) => base64Url(new TextEncoder().encode(JSON.stringify(value)));
  const head = `${encode({ alg: 'ES256', kid: key.keyId })}.${encode({
    iss: key.teamId,
    iat,
    exp: iat + SECRET_TTL_S,
    aud: AUDIENCE,
    sub: clientId,
  })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, new TextEncoder().encode(head));
  return `${head}.${base64Url(new Uint8Array(signature))}`;
}

/** The `sub` of an id_token. Not verified: it comes straight from Apple over TLS. */
function subjectOf(idToken: unknown): string | null {
  if (typeof idToken !== 'string') return null;
  try {
    const payload = idToken.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const sub = JSON.parse(atob(payload))?.sub;
    return typeof sub === 'string' ? sub : null;
  } catch {
    return null;
  }
}

/** Apple's own error codes are a short fixed list; anything else is not repeated in the logs. */
async function appleError(step: string, res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const code = typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? ` ${body.error}` : '';
  return `${step} ${res.status}${code}`;
}

export async function revokeApplePermission(args: {
  authorization: AppleAuthorization | null;
  /** Apple's id of the account being deleted; null when it has no Apple identity. */
  subject: string | null;
  key: AppleKey | null;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  budgetMs?: number;
}): Promise<AppleRevocation> {
  const { authorization, subject, key, fetchImpl = fetch, nowMs = Date.now(), budgetMs = APPLE_BUDGET_MS } = args;
  if (!subject) return { status: 'skipped', reason: 'no_apple_identity' };
  if (!authorization) return { status: 'skipped', reason: 'no_code' };
  if (!key) return { status: 'skipped', reason: 'not_configured' };

  const clientId = CLIENT_IDS[authorization.app];
  let secret: string;
  try {
    secret = await appleClientSecret(key, clientId, nowMs);
  } catch {
    return { status: 'failed', reason: 'bad_key' };
  }
  try {
    const signal = AbortSignal.timeout(budgetMs);
    const post = (url: string, fields: Record<string, string>) =>
      fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, client_secret: secret, ...fields }).toString(),
        signal,
      });

    const exchanged = await post(TOKEN_URL, { grant_type: 'authorization_code', code: authorization.code });
    if (!exchanged.ok) return { status: 'failed', reason: await appleError('token', exchanged) };
    const tokens = (await exchanged.json()) as { id_token?: unknown; refresh_token?: unknown; access_token?: unknown };

    // Another Apple ID signed in on the sheet: its permission is not this account's.
    if (subjectOf(tokens.id_token) !== subject) return { status: 'skipped', reason: 'other_apple_id' };

    const hint = typeof tokens.refresh_token === 'string' ? 'refresh_token' : 'access_token';
    const token = tokens[hint];
    if (typeof token !== 'string') return { status: 'failed', reason: 'token without tokens' };
    const revoked = await post(REVOKE_URL, { token, token_type_hint: hint });
    return revoked.ok ? { status: 'revoked' } : { status: 'failed', reason: await appleError('revoke', revoked) };
  } catch (e) {
    // The name only: a message could carry the key or the request.
    return { status: 'failed', reason: e instanceof Error ? e.name : 'unknown_error' };
  }
}
