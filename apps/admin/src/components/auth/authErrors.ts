// ============================================================
// Panel sign-in: what a Supabase Auth error means for the person, as an i18n
// key of the admin namespace (auth_errors.*).
//
// The pages used to show `error.message` as it came, in English ("Invalid
// login credentials"). Every error now maps to a Spanish text that says what to
// do, decided by the error's `code` and `status`, never by its English message.
// A code this module does not know gets the generic text of its context: a raw
// technical text never reaches the screen.
// ============================================================

/** Where the error happened: the generic fallback and some codes depend on it. */
export type AuthErrorContext =
  /** signInWithPassword on /login. */
  | 'password'
  /** signInWithOAuth (Google) on /login, /sin-acceso and /invitacion. */
  | 'google'
  /** resetPasswordForEmail on /forgot-password. */
  | 'reset_request'
  /** updateUser({ password }) on /reset-password. */
  | 'password_update';

export const AUTH_ERROR_KEYS = [
  'auth_errors.wrong_password',
  'auth_errors.email_not_confirmed',
  'auth_errors.blocked',
  'auth_errors.no_access',
  'auth_errors.too_many_attempts',
  'auth_errors.network',
  'auth_errors.invalid_email',
  'auth_errors.same_password',
  'auth_errors.weak_password',
  'auth_errors.reset_link_expired',
  'auth_errors.google_failed',
  'auth_errors.sign_in_failed',
  'auth_errors.reset_request_failed',
  'auth_errors.password_update_failed',
] as const;

export type AuthErrorKey = (typeof AUTH_ERROR_KEYS)[number];

const GENERIC: Record<AuthErrorContext, AuthErrorKey> = {
  password: 'auth_errors.sign_in_failed',
  google: 'auth_errors.google_failed',
  reset_request: 'auth_errors.reset_request_failed',
  password_update: 'auth_errors.password_update_failed',
};

/** GoTrue's rate limits (error_code), whatever the endpoint. */
const RATE_LIMIT_CODES = new Set(['over_request_rate_limit', 'over_email_send_rate_limit', 'over_sms_send_rate_limit']);

/** The reset link's session is gone or no longer valid: the person asks for a new link. */
const EXPIRED_SESSION_CODES = new Set([
  'session_not_found',
  'session_expired',
  'refresh_token_not_found',
  'refresh_token_already_used',
  'bad_jwt',
  'reauthentication_needed',
]);

interface ErrorShape {
  name: string | null;
  code: string | null;
  status: number | null;
}

function readShape(error: unknown): ErrorShape {
  if (!error || typeof error !== 'object') return { name: null, code: null, status: null };
  const e = error as { name?: unknown; code?: unknown; status?: unknown };
  return {
    name: typeof e.name === 'string' ? e.name : null,
    code: typeof e.code === 'string' ? e.code : null,
    status: typeof e.status === 'number' ? e.status : null,
  };
}

/**
 * No answer from Supabase: offline, a timeout (makeTimeoutFetch aborts), or a 5xx. auth-js
 * wraps a failed fetch in AuthRetryableFetchError with status 0 and returns it as `error`.
 */
function isNetworkFailure({ name, status }: ErrorShape): boolean {
  if (name === 'AuthRetryableFetchError' || name === 'AbortError' || name === 'TimeoutError') return true;
  return status === 0 || (status !== null && status >= 500);
}

/**
 * The i18n key for an error returned or thrown by a Supabase Auth call.
 * Never returns null: anything unknown is the generic text of `context`.
 */
export function authErrorKey(error: unknown, context: AuthErrorContext): AuthErrorKey {
  const shape = readShape(error);
  const { code, status } = shape;

  if (code && RATE_LIMIT_CODES.has(code)) return 'auth_errors.too_many_attempts';
  if (status === 429) return 'auth_errors.too_many_attempts';
  if (isNetworkFailure(shape)) return 'auth_errors.network';
  // A blocked account is banned in GoTrue (admin_set_user_active, 00629).
  if (code === 'user_banned') return 'auth_errors.blocked';

  switch (context) {
    case 'password':
      if (code === 'invalid_credentials') return 'auth_errors.wrong_password';
      if (code === 'email_not_confirmed') return 'auth_errors.email_not_confirmed';
      if (code === 'email_address_invalid') return 'auth_errors.invalid_email';
      break;
    case 'reset_request':
      if (code === 'email_address_invalid') return 'auth_errors.invalid_email';
      break;
    case 'password_update':
      if (code === 'same_password') return 'auth_errors.same_password';
      if (code === 'weak_password' || shape.name === 'AuthWeakPasswordError') return 'auth_errors.weak_password';
      if ((code && EXPIRED_SESSION_CODES.has(code)) || shape.name === 'AuthSessionMissingError') {
        return 'auth_errors.reset_link_expired';
      }
      break;
    case 'google':
      break;
  }
  return GENERIC[context];
}

/**
 * The message for /login's `?error=` parameter, or null when there is none to show.
 * - `unauthorized`: the middleware found the account blocked, or could not read it.
 * - `oauth`: /auth/callback could not finish the Google sign-in.
 * Any other value shows nothing: a crafted link cannot put text on the page.
 */
export function loginParamErrorKey(param: string | null | undefined): AuthErrorKey | null {
  if (param === 'unauthorized') return 'auth_errors.no_access';
  if (param === 'oauth') return 'auth_errors.google_failed';
  return null;
}
