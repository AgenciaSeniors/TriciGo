// Which session may change the password on /reset-password (TG-121).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import {
  RECOVERY_MAX_AGE_MS,
  clearPasswordRecovery,
  isRecoverySession,
  markPasswordRecovery,
  recoveryAwareFetch,
  sessionIdOf,
  watchPasswordRecovery,
} from '../passwordRecovery';

function b64url(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function session(userId: string, sessionId?: string): Session {
  const claims: Record<string, unknown> = { sub: userId };
  if (sessionId) claims.session_id = sessionId;
  return {
    access_token: `${b64url({ alg: 'none' })}.${b64url(claims)}.x`,
    user: { id: userId },
  } as unknown as Session;
}

beforeEach(() => {
  clearPasswordRecovery();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('passwordRecovery', () => {
  it('reads the session_id claim, and nothing from a broken token', () => {
    expect(sessionIdOf(session('u', 's-1'))).toBe('s-1');
    expect(sessionIdOf(session('u'))).toBeNull();
    expect(sessionIdOf({ access_token: 'not-a-jwt' } as Session)).toBeNull();
    expect(sessionIdOf(null)).toBeNull();
  });

  it('only the marked session of the marked user counts', () => {
    markPasswordRecovery(session('u-1', 's-1'));
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(true);
    expect(isRecoverySession(session('u-1', 's-2'))).toBe(false);
    expect(isRecoverySession(session('u-2', 's-1'))).toBe(false);
    expect(isRecoverySession(null)).toBe(false);
  });

  it('a session without session_id is never a recovery session', () => {
    markPasswordRecovery(session('u-1'));
    expect(isRecoverySession(session('u-1'))).toBe(false);
  });

  it('the mark lasts an hour', () => {
    vi.useFakeTimers({ now: new Date('2026-12-11T12:00:00Z') });
    markPasswordRecovery(session('u-1', 's-1'));
    vi.setSystemTime(Date.now() + RECOVERY_MAX_AGE_MS - 1000);
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(true);
    vi.setSystemTime(Date.now() + 2000);
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(false);
  });

  it('the listener marks on PASSWORD_RECOVERY and forgets on SIGNED_OUT, and listens once', () => {
    const callbacks: Array<(event: string, s: Session | null) => void> = [];
    const client = {
      auth: {
        onAuthStateChange: (cb: (event: string, s: Session | null) => void) => {
          callbacks.push(cb);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    };
    watchPasswordRecovery(client as never);
    watchPasswordRecovery(client as never);
    expect(callbacks).toHaveLength(1);

    callbacks[0]!('SIGNED_IN', session('u-1', 's-1'));
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(false);
    callbacks[0]!('PASSWORD_RECOVERY', session('u-1', 's-1'));
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(true);
    callbacks[0]!('SIGNED_OUT', null);
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(false);
  });
});

describe('recoveryAwareFetch', () => {
  const TOKEN_URL = 'https://x.supabase.co/auth/v1/token?grant_type=pkce';

  /** A client whose storage holds `stored` as auth-js writes the code verifier (JSON). */
  function clientWith(stored: string | null) {
    const getItem = vi.fn(async (key: string) =>
      key === 'sb-x-auth-token-code-verifier' && stored !== null ? JSON.stringify(stored) : null,
    );
    return { client: { auth: { storage: { getItem }, storageKey: 'sb-x-auth-token' } }, getItem };
  }

  function exchange(verifier: string): RequestInit {
    return { method: 'POST', body: JSON.stringify({ auth_code: 'c', code_verifier: verifier }) };
  }

  function answer(s: Session, status = 200): Response {
    return new Response(JSON.stringify({ access_token: s.access_token, user: s.user }), { status });
  }

  it('marks the session of an exchange that sends the stored reset verifier, before auth-js reads it', async () => {
    const { client } = clientWith('v-123/PASSWORD_RECOVERY');
    const fetch = recoveryAwareFetch(async () => answer(session('u-1', 's-1')), () => client as never);
    const res = await fetch(TOKEN_URL, exchange('v-123'));
    // Marked by the time the answer reaches auth-js.
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(true);
    // auth-js still reads the answer itself.
    expect(await res.json()).toMatchObject({ user: { id: 'u-1' } });
  });

  it.each([
    ['a verifier without the reset suffix', 'v-123', 'v-123', 200],
    ['another verifier than the stored one', 'v-123/PASSWORD_RECOVERY', 'v-999', 200],
    ['a failed exchange', 'v-123/PASSWORD_RECOVERY', 'v-123', 400],
    ['no verifier stored', null, 'v-123', 200],
  ])('does not mark with %s', async (_name, stored, sent, status) => {
    const { client } = clientWith(stored);
    const fetch = recoveryAwareFetch(async () => answer(session('u-1', 's-1'), status), () => client as never);
    await fetch(TOKEN_URL, exchange(sent));
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(false);
  });

  it('marks nothing when the client does not expose its storage', async () => {
    const fetch = recoveryAwareFetch(async () => answer(session('u-1', 's-1')), () => ({ auth: {} }) as never);
    await fetch(TOKEN_URL, exchange('v-123'));
    const noClient = recoveryAwareFetch(async () => answer(session('u-1', 's-1')), () => undefined);
    await noClient(TOKEN_URL, exchange('v-123'));
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(false);
  });

  it('leaves every other request alone', async () => {
    const { client, getItem } = clientWith('v-123/PASSWORD_RECOVERY');
    const inner = vi.fn(async () => answer(session('u-1', 's-1')));
    const fetch = recoveryAwareFetch(inner, () => client as never);
    await fetch('https://x.supabase.co/auth/v1/token?grant_type=password', exchange('v-123'));
    await fetch(new URL('https://x.supabase.co/auth/v1/token?grant_type=refresh_token'), exchange('v-123'));
    await fetch('https://x.supabase.co/rest/v1/users', { method: 'GET' });
    expect(inner).toHaveBeenCalledTimes(3);
    expect(getItem).not.toHaveBeenCalled();
    expect(isRecoverySession(session('u-1', 's-1'))).toBe(false);
  });
});
