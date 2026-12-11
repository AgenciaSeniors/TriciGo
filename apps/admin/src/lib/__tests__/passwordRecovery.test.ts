// Which session may change the password on /reset-password (TG-121).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import {
  RECOVERY_MAX_AGE_MS,
  clearPasswordRecovery,
  isRecoverySession,
  markPasswordRecovery,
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
