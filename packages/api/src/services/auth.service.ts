// ============================================================
// TriciGo — Auth Service
// Phone-based OTP authentication via Supabase Auth
// ============================================================

import type { EmailConfirmationStatus, MarketingOptInSource, User } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import { forgetOnDevice } from '../accountDeletion';
import { askIfGone, endSessionOf, readSession, requireSession } from './_caller';
import { uploadFileFromUri } from './_storage-upload';

/**
 * Thrown when an OTP endpoint returns HTTP 429 (rate limited). Carries the
 * server-provided cooldown so the UI can keep the resend button disabled for
 * the right amount of time and tell the user how long to wait.
 */
export interface RateLimitError extends Error {
  code: 'rate_limited';
  /** Seconds the caller should wait before retrying. */
  retryAfterSec: number;
  /** Which limit it was, when the function says so. */
  reason?: string;
}

/**
 * send-sms-otp sends at most 20 codes a day to numbers outside Cuba, all callers
 * together. True when that is the limit that refused this send (TG-130): asking
 * for fewer codes does not help, a Cuban mobile or the next day does. The string
 * is a contract with supabase/functions/send-sms-otp/index.ts.
 */
export function isForeignCodesUsedUp(err: RateLimitError): boolean {
  return err.reason === 'foreign_daily_cap';
}

/**
 * True for an account deletion the server refused with a message the person can
 * act on (DELETION_ACTIVE_RIDE, DELETION_OPEN_CASE, DELETION_DEBT, ...). Show
 * `err.message` as is: it is the server's Spanish text.
 */
export function isAccountDeletionRefusal(err: unknown): err is AppError {
  return err instanceof AppError && err.code.startsWith('DELETION_');
}

/**
 * Thrown when send-sms-otp refuses because login-code SMS are paused
 * (platform_config.sms_otp_paused, migration 00705): HTTP 503 with
 * `reason: 'sms_paused'`. The UI says so instead of a generic error; nothing
 * the person types will make the code arrive until the team resumes them.
 */
export interface SmsPausedError extends Error {
  code: 'sms_paused';
}

export function isSmsPausedError(err: unknown): err is SmsPausedError {
  return err instanceof Error && (err as SmsPausedError).code === 'sms_paused';
}

// The 503 and `reason: 'sms_paused'` are a string contract with
// supabase/functions/send-sms-otp/index.ts (the pause switch branch). If one side
// renames it, the apps fall back to their generic message.
async function asSmsPausedError(error: unknown): Promise<SmsPausedError | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (!ctx || ctx.status !== 503) return null;
  try {
    const body = await ctx.clone().json();
    if (body?.reason !== 'sms_paused') return null;
  } catch {
    return null;
  }
  const e = new Error('sms_paused') as SmsPausedError;
  e.code = 'sms_paused';
  return e;
}

export function isRateLimitError(err: unknown): err is RateLimitError {
  return (
    err instanceof Error &&
    (err as RateLimitError).code === 'rate_limited' &&
    typeof (err as RateLimitError).retryAfterSec === 'number'
  );
}

/**
 * Inspect a supabase-js Functions error and, if it represents a 429, return a
 * typed RateLimitError. Returns null for any other error so callers can fall
 * back to generic handling.
 *
 * supabase-js puts the raw Response on `error.context` for HTTP errors. We read
 * the cooldown from the `Retry-After` header (works on native — no CORS), with a
 * fallback to the `retryAfterSec` field the edge function duplicates into the
 * JSON body (needed on web, where header access depends on CORS exposure).
 */
async function asRateLimitError(error: unknown): Promise<RateLimitError | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (!ctx || ctx.status !== 429) return null;

  let retryAfterSec = Number(ctx.headers?.get?.('Retry-After')) || 0;
  let reason: string | undefined;
  try {
    const body = await ctx.clone().json();
    if (!retryAfterSec && typeof body?.retryAfterSec === 'number') retryAfterSec = body.retryAfterSec;
    if (typeof body?.reason === 'string') reason = body.reason;
  } catch {
    /* body unreadable/consumed — fall through to default */
  }

  const e = new Error('rate_limited') as RateLimitError;
  e.code = 'rate_limited';
  // Default to the per-phone window (5 min) when the server didn't tell us.
  e.retryAfterSec = retryAfterSec > 0 ? retryAfterSec : 300;
  if (reason) e.reason = reason;
  return e;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** When to look again at an account that was asked to be deleted. Its token answers for an hour. */
const LATER_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_200_000];

/** Ends the session here of an account that is gone, now or as soon as the phone lets it. */
async function leaveDeletedAccount(userId: string, waits: number[]): Promise<boolean> {
  for (const ms of waits) {
    if (await endSessionOf(userId)) return true;
    await wait(ms);
  }
  return endSessionOf(userId);
}

/**
 * The deletion was asked for and it is not known how it ended. With the app open, GoTrue is asked
 * until it says the account is gone; then nothing of it stays here.
 */
async function finishDeletion(userId: string, token: string): Promise<void> {
  for (const ms of LATER_MS) {
    await wait(ms);
    const account = await askIfGone(token);
    if (account === 'refused') return;
    if (account === 'unknown') continue;
    await forgetOnDevice(userId);
    await leaveDeletedAccount(userId, LATER_MS);
    return;
  }
}

export const authService = {
  /**
   * Send OTP to a phone number via Twilio SMS Edge Function.
   */
  async sendOTP(phone: string) {
    const supabase = getSupabaseClient();
    // No __DEV__ bypass here — see verifyOTP for why the old one was removed.
    // Demo/review logins are handled SERVER-side by send-sms-otp (resolveDemoOtp,
    // gated on DEMO_PHONE + DEMO_OTP_CODE): it seeds a fixed code without sending
    // an SMS. That is the path production already uses, so dev builds now behave
    // identically instead of diverging.

    // Send OTP via Edge Function (Twilio SMS)
    const { data, error } = await supabase.functions.invoke('send-sms-otp', {
      body: { phone },
    });

    if (error) {
      // Surface rate-limit (429) as a typed error so the UI can show a clear
      // "too many requests, wait N" message instead of a generic failure.
      const rl = await asRateLimitError(error);
      if (rl) throw rl;
      const paused = await asSmsPausedError(error);
      if (paused) throw paused;
      throw error;
    }
    if (data?.error) throw new Error(data.error);
  },

  /**
   * Verify OTP code and establish a session.
   */
  async verifyOTP(phone: string, token: string) {
    const supabase = getSupabaseClient();
    // No __DEV__ bypass here (removed 2026-07-31 — dead since it was written in
    // c76d1853, 2026-03-20). It signed in as dev_<phone>@tricigo.test with a fixed
    // password, but NOTHING in this repo has ever created those users — 0 exist in
    // prod and no seed/script/migration makes them — so it always fell through.
    // Meanwhile sendOTP's twin bypass had already returned early without seeding a
    // code, so the fallback had nothing to validate: the two halves cancelled out
    // and a dev build could not log in AT ALL. It stayed invisible for months only
    // because dev clients persist their session and rarely reach the login screen.
    // Mirrors verifyPhoneLink below, which deliberately never had a bypass.

    // Verify OTP via Edge Function (validates against otp_codes table, creates session)
    const { data, error } = await supabase.functions.invoke('verify-otp', {
      body: { phone, code: token },
    });

    if (error) {
      // supabase-js wraps non-2xx EF responses in a FunctionsHttpError with the raw
      // Response on `context`. Surface the EF's stable `reason` (expired / invalid /
      // too_many_attempts) on `.code` so the UI can show a precise message instead
      // of a generic one. Fall back to the raw error when the body is unreadable.
      let reason: string | null = null;
      let efMsg: string | null = null;
      const ctx = (error as { context?: Response } | null)?.context;
      if (ctx) {
        try {
          const body = await ctx.clone().json();
          if (typeof body?.reason === 'string') reason = body.reason;
          if (typeof body?.error === 'string') efMsg = body.error;
        } catch {
          /* body unreadable/consumed — fall through to the raw error */
        }
      }
      if (reason || efMsg) {
        const e = new Error(efMsg ?? reason ?? 'Verification failed') as Error & { code?: string };
        if (reason) e.code = reason;
        throw e;
      }
      throw error;
    }
    if (data?.error) throw new Error(data.error);

    // Set the session from the Edge Function response
    if (data?.session) {
      await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
    }

    return data;
  },

  /**
   * Get the current authenticated session.
   */
  async getSession() {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    return data.session;
  },

  /**
   * The phone this account proved with a code, with its "+", or null. It is read from the session
   * and not from `users.phone`, which can hold a number nobody confirmed (00599), and only while the
   * session is still the one of that account.
   */
  async getConfirmedPhone(accountId: string): Promise<string | null> {
    const { data } = await getSupabaseClient().auth.getSession();
    const user = data.session?.user;
    // GoTrue keeps it without its "+".
    const digits = (user?.phone ?? '').replace(/\D/g, '');
    return user?.id === accountId && user.phone_confirmed_at && digits ? `+${digits}` : null;
  },

  /**
   * Calls back after every change of the session: another account, another phone, one that was
   * confirmed or a renewed token. Later and not inside GoTrue's own call, where reading the session
   * waits for itself. Returns how to stop: a change that was on its way is not told after that.
   */
  onSessionChange(changed: () => void): () => void {
    let stopped = false;
    const { data } = getSupabaseClient().auth.onAuthStateChange(() => {
      setTimeout(() => { if (!stopped) changed(); }, 0);
    });
    return () => {
      stopped = true;
      data.subscription.unsubscribe();
    };
  },

  /**
   * Get the current user profile from the users table.
   * Uses getUser() to verify the token with the server, then fetches the DB profile.
   */
  async getCurrentUser(): Promise<User | null> {
    const supabase = getSupabaseClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    if (!authUser) return null;

    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', authUser.id)
      .single();
    if (error) throw error;
    return data as User;
  },

  /**
   * Fast user profile fetch using a known user ID (skips auth.getUser() verification).
   * Use this for session restoration when you already have a valid session.
   */
  async getUserById(userId: string): Promise<User | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', userId)
      .single();
    if (error) throw error;
    return data as User;
  },

  /**
   * Update the current user's profile.
   */
  async updateProfile(userId: string, updates: Partial<User>) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();
    if (error) throw error;
    return data as User;
  },

  /**
   * Record the user's consent to marketing (00618; see User.marketing_opt_in).
   * The database stamps the time. Returns `null` while the consent columns do
   * not exist yet, so a signup never fails on it: the user is asked again later.
   */
  async setMarketingOptIn(
    userId: string,
    optIn: boolean,
    source: MarketingOptInSource,
  ): Promise<User | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .update({ marketing_opt_in: optIn, marketing_opt_in_source: source })
      .eq('id', userId)
      .select()
      .single();
    if (error) {
      if (error.code === 'PGRST204' && /marketing_opt_in/.test(error.message ?? '')) return null;
      throw error;
    }
    return data as User;
  },

  /**
   * Re-send an answer the person gave earlier and that may not have been saved
   * (TG-74). It only fills a consent that is still empty, and the condition is
   * in the write itself: an answer given later, in Settings or in another app,
   * always stays. Returns the profile as the server has it, with that later
   * answer if there is one, or `null` while the columns do not exist.
   */
  async fillMarketingOptIn(
    userId: string,
    optIn: boolean,
    source: MarketingOptInSource,
  ): Promise<User | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .update({ marketing_opt_in: optIn, marketing_opt_in_source: source })
      .eq('id', userId)
      .is('marketing_opt_in', null)
      .select();
    if (error) {
      // PGRST204: not in the schema cache. 42703: the filter names a missing column.
      if (['PGRST204', '42703'].includes(error.code) && /marketing_opt_in/.test(error.message ?? '')) return null;
      throw error;
    }
    const filled = (data as User[] | null)?.[0];
    return filled ?? this.getUserById(userId);
  },

  /**
   * Upload an avatar image to Supabase Storage and update the user profile.
   *
   * @param userId - The user's ID
   * @param fileUri - Local file URI (from expo-image-picker)
   * @returns Public URL of the uploaded avatar
   */
  async uploadAvatar(userId: string, fileUri: string): Promise<string> {
    const supabase = getSupabaseClient();

    const filePath = `${userId}/avatar.jpg`;

    // RN-safe upload via FormData (fetch+blob fails on Android — see _storage-upload.ts).
    await uploadFileFromUri('avatars', filePath, fileUri, {
      fileName: 'avatar.jpg',
      mimeType: 'image/jpeg',
      upsert: true,
    });

    // Get public URL
    const { data: urlData } = supabase.storage
      .from('avatars')
      .getPublicUrl(filePath);

    // Append cache-buster to force refresh
    const publicUrl = `${urlData.publicUrl}?t=${Date.now()}`;

    // Update profile
    await this.updateProfile(userId, { avatar_url: publicUrl });

    return publicUrl;
  },

  /**
   * Sign out the current user ON THIS DEVICE ONLY.
   *
   * The `scope: 'local'` is load-bearing and must stay explicit.
   * `supabase.auth.signOut()` defaults to `scope: 'global'`
   * (verified in @supabase/auth-js 2.99.1,
   * `GoTrueClient.js:1745` — `async signOut(options = { scope:
   * 'global' })`), which terminates EVERY session the user has.
   * This method backs the ordinary "Cerrar sesión" button, so the
   * default made logging out of the web also kick the phone —
   * for a driver, mid-shift and with no explanation. Use
   * `signOutAllDevices()` when the user actually asked for that.
   *
   * CC-01 (security audit 2026-05-23, mig 00297): we also call
   * `revoke_user_tokens()` to write a server-side revocation
   * timestamp, intended to close the ~1h window where a captured
   * JWT stays server-valid post-logout.
   *
   * NOTE: that revocation is currently INERT. `revoke_user_tokens`
   * only upserts a row into `auth_revocations`, and the only
   * reader — `is_session_revoked()` — has zero callers: no RPC and
   * no RLS policy references it (verified against production
   * 2026-07-25). The call is kept because it costs nothing, still
   * records an audit trail, and starts working the moment
   * `is_session_revoked()` is wired into RLS. Do not mistake it for
   * an active control.
   *
   * The revoke call is best-effort: if the RPC fails (network,
   * migration not yet deployed, transient DB error), we still
   * complete the signOut so the user UX isn't blocked.
   */
  async signOut() {
    const supabase = getSupabaseClient();

    await this._recordRevocation('user_signout');

    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) throw error;
  },

  /**
   * Sign out the current user on ALL devices, terminating every
   * active session server-side (all refresh tokens are destroyed).
   *
   * Backs the "Cerrar sesión en todos los dispositivos" action on
   * the devices screen — the one case where the global scope is
   * what the user actually asked for.
   *
   * Caveat worth knowing: access tokens already issued stay valid
   * until they expire (~1h), so other devices are cut off at their
   * next token refresh rather than instantly. That is a GoTrue
   * property, not something this method can tighten.
   */
  async signOutAllDevices() {
    const supabase = getSupabaseClient();

    await this._recordRevocation('user_signout_all_devices');

    const { error } = await supabase.auth.signOut({ scope: 'global' });
    if (error) throw error;
  },

  /**
   * Best-effort audit row in `auth_revocations`. Never throws —
   * a failure here must not block the user from signing out.
   * See the note in `signOut()` about this being inert today.
   */
  async _recordRevocation(reason: string) {
    const supabase = getSupabaseClient();
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.id) {
        await supabase.rpc('revoke_user_tokens', {
          p_user_id: user.id,
          p_reason: reason,
        });
      }
    } catch {
      // Migration may not be applied yet (frontend-tolerant);
      // or transient error. The signOut still runs.
    }
  },

  /** True when this session's account can sign in with Apple. Read from the session on the phone; false when unknown. */
  async hasAppleIdentity(): Promise<boolean> {
    try {
      const session = await readSession();
      const providers: unknown = session?.user?.app_metadata?.providers;
      return Array.isArray(providers) && providers.includes('apple');
    } catch {
      return false;
    }
  },

  /**
   * Request hard-delete of the calling user's account. Invokes the
   * `delete-account` edge function which (1) anonymizes all
   * non-CASCADE FK references to the user via
   * `anonymize_user_references()` (preserves financial/audit trail
   * with anonymous customer_id, reviewer_id, etc.), (2) cleans the
   * avatar from storage best-effort, (3) calls
   * `auth.admin.deleteUser()` which cascades through public.users
   * and the CASCADE-flagged children (wallet_accounts,
   * trusted_contacts, notifications, recurring_rides,
   * driver_profiles). Deletion is immediate and irreversible — no
   * grace period.
   *
   * The user_id is derived server-side from the JWT, not from a
   * parameter, so the client can never delete another user's
   * account even if it has their JWT.
   *
   * On success, the local session is signed out and the
   * RootNavigator in `_layout.tsx` redirects to `/(auth)/login`
   * (detects `!isAuthenticated`).
   *
   * When the server refuses (a ride in progress, an open report or
   * dispute, a debt, a payment in flight), it throws an AppError whose
   * code starts with DELETION_ and whose message is the server's Spanish
   * text, ready to show (see isAccountDeletionRefusal).
   *
   * When this device cannot say who is signed in, it throws before asking
   * the server for anything: the person can try again.
   *
   * `apple` is a fresh code of Apple's sheet, and the app that showed it: with it the server also revokes
   * TriciGo's permission at Apple, after the deletion. Without it, everything
   * else is the same. `appleRevoked` is true only when the server says so (an
   * older function says nothing, and does not revoke).
   */
  async deleteAccount(apple?: { code: string; app: 'client' | 'driver' }): Promise<{ appleRevoked: boolean }> {
    const supabase = getSupabaseClient();
    // Without knowing whose account it is, nothing is deleted: what this device keeps of it would
    // stay. The request carries this same session's token, so the account deleted is this one.
    const { userId, token } = await requireSession(supabase);
    const { data, error } = await supabase.functions.invoke('delete-account', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: apple ? { apple } : {},
    });
    if (error) {
      const ctx = (error as { context?: Response } | null)?.context;
      if (ctx && typeof ctx.clone === 'function') {
        try {
          const body = await ctx.clone().json();
          if (
            typeof body?.error === 'string' &&
            body.error.startsWith('deletion_') &&
            typeof body?.message === 'string' &&
            body.message.trim()
          ) {
            throw new AppError(body.message, body.error.toUpperCase(), ctx.status);
          }
        } catch (e) {
          if (e instanceof AppError) throw e;
          /* body unreadable/consumed — fall through to the raw error */
        }
      }
      // The answer can be lost after the server deleted the account. GoTrue knows.
      if (await askIfGone(token) !== 'gone') {
        // No connection, or the server has not finished: the account can still go away.
        void finishDeletion(userId, token);
        throw error;
      }
    }
    await forgetOnDevice(userId);
    // The account is gone: a session that cannot be read now does not turn it into a failed deletion.
    if (!(await leaveDeletedAccount(userId, [250, 750]))) void leaveDeletedAccount(userId, LATER_MS);
    return { appleRevoked: data?.apple === 'revoked' };
  },

  /**
   * Listen for auth state changes.
   */
  onAuthStateChange(
    callback: (event: string, session: unknown) => void,
  ) {
    const supabase = getSupabaseClient();
    return supabase.auth.onAuthStateChange(callback);
  },

  // ==================== SOCIAL LOGIN ====================

  /**
   * Sign in with Google OAuth.
   * Returns the URL to redirect to for Google authentication.
   */
  async signInWithGoogle(redirectTo?: string) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    });
    if (error) throw error;
    return data;
  },

  /**
   * Sign in with Apple OAuth.
   * Returns the URL to redirect to for Apple authentication.
   */
  async signInWithApple(redirectTo?: string) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'apple',
      options: {
        redirectTo,
      },
    });
    if (error) throw error;
    return data;
  },

  /**
   * Native Sign in with Apple (iOS only).
   *
   * Exchanges the identity token from the native Apple sheet
   * (expo-apple-authentication's `signInAsync`) for a Supabase session via
   * `signInWithIdToken`. This is the flow Apple REQUIRES on iOS (the native
   * AuthenticationServices sheet) — NOT the web OAuth redirect used by
   * `signInWithApple` (which Apple rejects for native apps under Guideline 4.0).
   *
   * The native `AppleAuthentication.signInAsync()` call lives in the app layer
   * (expo-apple-authentication is a native module, unavailable in this
   * platform-agnostic package); this method only performs the Supabase
   * exchange. Supabase verifies the token against Apple's public keys, so the
   * Apple provider must be enabled with the app bundle IDs as Client IDs.
   *
   * `profile.fullName` carries what the native sheet handed back in
   * `credential.fullName`, and persisting it here is NOT optional polish —
   * it is a store-review requirement (Guideline 4: never ask for what
   * AuthenticationServices already gave you). Two facts force this shape:
   *
   *  - Apple returns the name ONLY on the very first authorization of an
   *    Apple ID for a bundle ID, and it never travels in the identity token.
   *    So `handle_new_user` cannot see it — the trigger writes `full_name=''`
   *    and the name is gone for good unless the caller stores it right here.
   *  - The web/Android OAuth path gets this for free (Apple posts the name to
   *    Supabase, it lands in `raw_user_meta_data`, the trigger copies it), so
   *    this is the native flow catching up to the one that already works.
   */
  async signInWithAppleIdToken(
    identityToken: string,
    profile?: { fullName?: string | null },
  ) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: 'apple',
      token: identityToken,
    });
    if (error) throw error;

    const fullName = profile?.fullName?.trim();
    const userId = (data as { user?: { id?: string } } | null)?.user?.id;
    if (fullName && userId) {
      try {
        await supabase
          .from('users')
          .update({ full_name: fullName })
          .eq('id', userId)
          // Fill a blank only. A returning user who renamed themselves in
          // Perfil must not get Apple's copy stamped back over it.
          .eq('full_name', '');
        // Keep auth metadata in step with the OAuth path so later sessions
        // and any consumer reading user_metadata see the same name.
        await supabase.auth.updateUser({ data: { full_name: fullName } });
      } catch {
        // Best effort by design: losing the name costs a pre-filled field,
        // losing the session would be a broken login. The phone screen still
        // offers the name as an optional field.
      }
    }

    return data;
  },

  /**
   * Link a phone number to the current OAuth account.
   * Used after social login when user needs to verify their phone.
   *
   * Sends the OTP through the `send-sms-otp` Edge Function (D7 Networks) —
   * the SAME chain as the login OTP. It must NOT use
   * `supabase.auth.updateUser({ phone })`: that triggers GoTrue's native
   * phone_change SMS via Twilio, which does not deliver to Cuba (+53).
   * D7 is the sole SMS provider since PR #462.
   */
  async linkPhone(phone: string) {
    const supabase = getSupabaseClient();

    // Send OTP via Edge Function (D7 SMS → otp_codes), same as sendOTP.
    // No __DEV__ bypass here: verifyPhoneLink validates against otp_codes
    // (no password-login fallback like verifyOTP has), so skipping the send
    // would make the link flow unverifiable in dev.
    const { data, error } = await supabase.functions.invoke('send-sms-otp', {
      body: { phone },
    });

    if (error) {
      // Surface rate-limit (429) as a typed error so the UI can show a clear
      // "too many requests, wait N" message instead of a generic failure.
      const rl = await asRateLimitError(error);
      if (rl) throw rl;
      const paused = await asSmsPausedError(error);
      if (paused) throw paused;
      throw error;
    }
    if (data?.error) throw new Error(data.error);
  },

  /**
   * Verify phone link OTP.
   *
   * Validates the code through the `link-phone` Edge Function, which checks
   * it against otp_codes (`verify_cuba_otp` — the same source send-sms-otp
   * writes and verify-otp reads), rejects phones owned by another active
   * account (PHONE_TAKEN), and links the phone server-side (auth.users with
   * phone_confirm + public.users mirror). Replaces
   * `supabase.auth.verifyOtp({ type: 'phone_change' })`, which only works
   * with GoTrue-sent SMS (Twilio — undeliverable to +53; see linkPhone).
   */
  async verifyPhoneLink(phone: string, token: string) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('link-phone', {
      body: { phone, code: token },
    });

    if (error) {
      // supabase-js wraps non-2xx EF responses in a FunctionsHttpError with
      // the raw Response on `context` — surface the EF's stable error code
      // (INVALID_CODE / PHONE_TAKEN / ...) with a clear message when readable.
      let efCode: string | null = null;
      const ctx = (error as { context?: Response } | null)?.context;
      if (ctx) {
        try {
          const body = await ctx.clone().json();
          if (typeof body?.error === 'string') efCode = body.error;
        } catch {
          /* body unreadable/consumed — fall through to the raw error */
        }
      }
      if (efCode) {
        const message =
          efCode === 'INVALID_CODE'
            ? 'Invalid or expired code'
            : efCode === 'PHONE_TAKEN'
              ? 'Phone number already in use by another account'
              : efCode;
        const e = new Error(message) as Error & { code: string };
        e.code = efCode;
        throw e;
      }
      throw error;
    }
    if (data?.error || data?.success !== true) {
      throw new Error(typeof data?.error === 'string' ? data.error : 'Phone link failed');
    }
    return data;
  },

  /**
   * Promote the profile email to a REAL auth identity (backup way in).
   *
   * Phone-only accounts carry a synthetic `phone_<n>@tricigo.app` in
   * auth.users, so a correo typed into the profile screen only ever landed in
   * public.users — cosmetic, useless for signing in. Measured 2026-08-16: 63 of
   * 90 drivers had a real address stored that way, and during the 15h SMS
   * outage of 2026-08-15 not one of them could use it.
   *
   * The `add-email-with-verification` Edge Function does the work: it stores the
   * address in public.users (unconfirmed) and mails a one-use confirmation link.
   * auth.users.email is written only by `confirm-email`, once the link is opened,
   * and that is also what stamps users.email_verified_at. Calling it again for the
   * same address resends the link (the previous one stops working).
   *
   * SAFE FOR PHONE LOGIN: replacing the synthetic address does NOT strand the
   * user, because `lookup_auth_user_by_contact` (used by verify-otp) matches on
   * phone OR email and *prefers* the phone — and all 350 phone-origin accounts
   * have a confirmed auth.users.phone.
   *
   * Errors surface the EF's stable codes so the UI can explain itself:
   * `email_already_taken`, `invalid_email`, `unauthorized`, and `rate_limited`
   * for its 429 (5 per account and 10 per IP an hour).
   */
  async addBackupEmail(email: string) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('add-email-with-verification', {
      body: { email },
    });

    if (error) {
      // supabase-js wraps non-2xx EF responses in a FunctionsHttpError with the
      // raw Response on `context` — same unwrapping as verifyPhoneLink above.
      let efCode: string | null = null;
      const ctx = (error as { context?: Response } | null)?.context;
      if (ctx?.status === 429) {
        // The 429 body is a sentence ("Too many requests. Try again later."), not a code.
        efCode = 'rate_limited';
      } else if (ctx) {
        try {
          const body = await ctx.clone().json();
          if (typeof body?.error === 'string') efCode = body.error;
        } catch {
          /* body unreadable/consumed — fall through to the raw error */
        }
      }
      if (efCode) {
        const e = new Error(efCode) as Error & { code: string };
        e.code = efCode;
        throw e;
      }
      throw error;
    }

    if (data?.error || data?.success !== true) {
      const code = typeof data?.error === 'string' ? data.error : 'add_email_failed';
      const e = new Error(code) as Error & { code: string };
      e.code = code;
      throw e;
    }
    return data;
  },

  /**
   * Whether the caller's users.email is proven (00643 get_my_email_status, the 00635
   * rule): `none` (no real address), `unconfirmed` or `proven`, plus when the newest
   * still-valid confirmation link was sent. Null on any failure (the migration not
   * applied yet, no network): callers then show no notice.
   */
  async getMyEmailStatus(): Promise<EmailConfirmationStatus | null> {
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.rpc('get_my_email_status');
      if (error) return null;
      const row = (Array.isArray(data) ? data[0] : data) as
        | { email?: unknown; status?: unknown; link_sent_at?: unknown }
        | null
        | undefined;
      if (!row) return null;
      const status = row.status;
      if (status !== 'none' && status !== 'unconfirmed' && status !== 'proven') return null;
      return {
        email: typeof row.email === 'string' ? row.email : null,
        status,
        linkSentAt: typeof row.link_sent_at === 'string' ? row.link_sent_at : null,
      };
    } catch {
      return null;
    }
  },

  /**
   * Ask for a sign-in link by email — the way in when SMS is down.
   *
   * Only works for accounts whose email was promoted to a real identity first
   * (see addBackupEmail). The link lands on `<scheme>://auth/callback`, which
   * useAuthDeepLink() already handles for the Google flow, so the session is set
   * by the same path.
   *
   * ANTI-ENUMERATION: the Edge Function answers `{success:true}` whether or not
   * the account exists, so callers MUST NOT treat the response as proof that an
   * email is registered — show the same "revisá tu correo" either way.
   *
   * `app` picks the redirect server-side (driver | client | web); the URL is
   * never accepted from the client, since a free redirect would leak the tokens
   * that ride in the link's fragment.
   */
  async sendEmailLoginLink(email: string, app: 'driver' | 'client' | 'web') {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('send-login-email-link', {
      body: { email, app },
    });

    if (error) {
      const rl = await asRateLimitError(error);
      if (rl) throw rl;
      throw error;
    }
    if (data?.error) {
      const e = new Error(String(data.error)) as Error & { code: string };
      e.code = String(data.error);
      throw e;
    }
    return data;
  },
};
