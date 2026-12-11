import type { Session, SupabaseClient } from '@supabase/supabase-js';

/**
 * Which session came from a password reset link (TG-121).
 *
 * /reset-password changes the password only for a session that GoTrue opened from the
 * reset e-mail in this browser tab: any other session (a laptop left signed in) could
 * otherwise change the password and sign every other session out.
 *
 * auth-js tells it with the PASSWORD_RECOVERY event: when it exchanges the link's code,
 * the code verifier it stored at resetPasswordForEmail ends in "/PASSWORD_RECOVERY"
 * (@supabase/auth-js 2.99.1, helpers.getCodeChallengeAndMethod). The token's `amr` does
 * not say it. The browser client is one per page (@supabase/ssr) and AdminShell creates
 * it before the page, so the exchange and the event can happen before the page listens:
 * createBrowserClient calls watchPasswordRecovery right after creating the client, and
 * the page reads the mark it leaves.
 *
 * The mark is the session's `session_id` claim (it survives token refreshes) and the
 * user, kept in sessionStorage for this tab, for RECOVERY_MAX_AGE_MS. A session with no
 * `session_id` never counts.
 */

const STORAGE_KEY = 'tricigo_password_recovery';
/** A reset link opened more than an hour ago no longer changes the password from this tab. */
export const RECOVERY_MAX_AGE_MS = 60 * 60 * 1000;

interface RecoveryMark {
  userId: string;
  sessionId: string;
  at: number;
}

let memoryMark: RecoveryMark | null = null;
const watched = new WeakSet<object>();

/** The `session_id` claim of the session's access token, or null. */
export function sessionIdOf(session: Pick<Session, 'access_token'> | null | undefined): string | null {
  const payload = session?.access_token?.split('.')[1];
  if (!payload) return null;
  try {
    const text = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const claims = JSON.parse(text) as Record<string, unknown>;
    return typeof claims.session_id === 'string' && claims.session_id ? claims.session_id : null;
  } catch {
    return null;
  }
}

function readMark(): RecoveryMark | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return memoryMark;
    const mark = JSON.parse(raw) as Partial<RecoveryMark>;
    if (typeof mark.userId !== 'string' || typeof mark.sessionId !== 'string' || typeof mark.at !== 'number') {
      return null;
    }
    return { userId: mark.userId, sessionId: mark.sessionId, at: mark.at };
  } catch {
    return memoryMark;
  }
}

/** Records that this session came from a reset link. */
export function markPasswordRecovery(session: Session | null | undefined): void {
  const sessionId = sessionIdOf(session);
  const userId = session?.user?.id;
  if (!sessionId || !userId) return;
  memoryMark = { userId, sessionId, at: Date.now() };
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memoryMark));
  } catch {
    // Storage blocked: the mark lives in memory for this page.
  }
}

export function clearPasswordRecovery(): void {
  memoryMark = null;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
}

/** True only for the session a reset link opened in this tab, within the hour. */
export function isRecoverySession(session: Session | null | undefined): boolean {
  const sessionId = sessionIdOf(session);
  const userId = session?.user?.id;
  if (!sessionId || !userId) return false;
  const mark = readMark();
  if (!mark || mark.sessionId !== sessionId || mark.userId !== userId) return false;
  // Math.abs: a clock that jumped back must not stretch the hour.
  return Math.abs(Date.now() - mark.at) < RECOVERY_MAX_AGE_MS;
}

/** Listens for PASSWORD_RECOVERY on this client, once. Call it right after creating the client. */
export function watchPasswordRecovery(client: Pick<SupabaseClient, 'auth'>): void {
  if (typeof window === 'undefined' || watched.has(client)) return;
  watched.add(client);
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') markPasswordRecovery(session);
    else if (event === 'SIGNED_OUT') clearPasswordRecovery();
  });
}
