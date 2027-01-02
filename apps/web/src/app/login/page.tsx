'use client';

import { Wordmark } from '@/components/ui/Wordmark';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getSupabaseClient, authService, referralService, isForeignCodesUsedUp, isRateLimitError, isSmsPausedError, type RateLimitError } from '@tricigo/api';
import {
  createOtpSendGate,
  formatOtpCountdown,
  isValidContactPhone,
  normalizeContactPhone,
  otpCountdownLeft,
  otpResendSeconds,
  startOtpCountdown,
  tickOtpCountdown,
  formatPhoneForDisplay,
} from '@tricigo/utils';
import { PENDING_LOGIN_STORAGE_KEY, serializePendingLogin } from '@tricigo/utils/authCallback';
import { useTranslation } from '@tricigo/i18n/web';
import { useAuth } from '../providers';
import { registerWebLoginDevice } from '@/lib/webDevice';
import { otpWaitText } from '@/lib/otpWaitText';
import { loginSubtitleKey, peekReturnTo, popReturnTo, rememberReturnTo } from '@/lib/loginReturn';
import { DEMO_MODE, DEMO_DIAL_CODES, isValidDemoPhone, normalizeDemoPhone } from '@/config/demo';

type Step = 'phone' | 'otp';

// sessionStorage key shared with /refer/[code] so a rider who clicks
// a referral link, then signs in via OAuth (Google/Apple) round-trips
// off-page, still applies the code on return.
const PENDING_REFERRAL_KEY = 'tricigo_pending_referral';

// Sign in with Apple is live: the Apple Developer org account (Team 3762RDMMD2)
// was approved and the Apple OAuth provider is enabled in Supabase (Services ID
// com.tricigo.signin, verified 302 -> appleid.apple.com on 2026-06-27).
const APPLE_SIGN_IN_ENABLED = true;

/**
 * Lets the Google/Apple redirect sign this browser in. The client takes a
 * session from the URL only within minutes of this call (see
 * detectWebSessionInUrl in @tricigo/api), so a link built with someone else's
 * tokens cannot swap the account.
 */
function markLoginStarted(): void {
  try {
    localStorage.setItem(PENDING_LOGIN_STORAGE_KEY, serializePendingLogin('oauth', Date.now()));
  } catch {
    // Storage blocked: the redirect will not sign in, and the user can retry.
  }
}

export default function LoginPage() {
  const router = useRouter();
  // 'common' namespace — auth keys are shared across web/client/driver
  // so the rider sees the same OTP/login copy whichever surface they
  // sign in from. Web.docx 2026-05-08: "que el mensaje de registro se
  // aplique en todos lados".
  const { t } = useTranslation('common');
  const { t: tw } = useTranslation('web');
  const { isAuthenticated, isLoading } = useAuth();
  const [step, setStep] = useState<Step>('phone');
  // Demo mode: local number + dial-code picker (CU/BR). Prod: prefilled +53.
  const [phone, setPhone] = useState(DEMO_MODE ? '' : '+53');
  const [dialCode, setDialCode] = useState<string>(DEMO_MODE ? DEMO_DIAL_CODES[0]!.code : '+53');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendConfirm, setResendConfirm] = useState(false);
  // True from the moment a code is checked until the page moves on. The session
  // arrives before routeAfterAuth ends; without this, the "already logged in"
  // effect used up the ?return= destination and routeAfterAuth went to /book.
  const [finishingSignIn, setFinishingSignIn] = useState(false);
  // Where the person was going, for the subtitle. Null on the server and first render.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [pendingReferralCode, setPendingReferralCode] = useState<string | null>(null);
  // The resend button counts down to a deadline, not by ticks: a background tab runs its
  // timers late (Chrome, once a minute after 5 min), and after a 429 the wait can be hours.
  // Time that passed counts; a clock set back moves the deadline back with it.
  const [resendCountdown, setResendCountdown] = useState(() => startOtpCountdown(0, Date.now()));
  const resendTimer = otpCountdownLeft(resendCountdown);
  const resendCounting = resendTimer > 0;
  const holdResend = (sec: number) => setResendCountdown(startOtpCountdown(sec, Date.now()));
  // False after a 429: the code step then asks for the last code that arrived, since none was sent.
  const [codeJustSent, setCodeJustSent] = useState(true);
  // Ties each answer of send-sms-otp to the number on screen. The number can change while a send
  // is out (typing in the field, "Cambiar número" during a resend); a late answer for the old number
  // must not hold the resend of the new one, nor restart its clock (same gate as the apps).
  const [sendGate] = useState(createOtpSendGate);
  // Phone normalized to E.164 (+53…, +34…) — what we actually send/verify against.
  const [normalizedPhone, setNormalizedPhone] = useState('');
  // The day's codes for other countries ran out: the page stays on the number, and offers
  // the code step for a code that arrived before the page was reloaded.
  const [offerCode, setOfferCode] = useState(false);
  // True after a 429 for the number on screen: "Enviar código" stays off until the server's
  // wait ends, as "Reenviar código" does on the code step. Editing the number turns it back on
  // (as in the apps' login): the per-number limits are the ones that trip, and if another number
  // hits a cap too, its own 429 shows its own wait.
  const [sendBlocked, setSendBlocked] = useState(false);
  const sendHeld = sendBlocked && resendCounting;

  // Resend countdown (parity con verify-otp móvil): one tick a second while it runs.
  useEffect(() => {
    if (!resendCounting) return;
    const id = setInterval(() => setResendCountdown((c) => tickOtpCountdown(c, Date.now())), 1000);
    return () => clearInterval(id);
  }, [resendCounting]);

  // bfcache: coming back with the browser's Back button from the Google/Apple
  // consent screen restores this page from the back-forward cache with
  // loading=true intact (set before signInWithOAuth navigated away and never
  // reset on the happy path) — every button stayed disabled until a manual
  // reload. `pageshow` with persisted=true fires exactly on that restore.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setLoading(false);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // Capture ?return=<path> (page guards like /empresas/registro send it) so
  // the user lands back where they were going. Stored in sessionStorage to
  // survive the OAuth round-trip. Also surface ?error=oauth, set by
  // /auth/callback when the provider returns an error (user cancelled).
  // The query is read from the URL on mount, not with useSearchParams: Next
  // renders a page that calls useSearchParams only in the browser, so the
  // server HTML had no form and a slow phone showed a blank page (TG-60).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    const oauthError = searchParams.get('error') === 'oauth';
    // A login opened without ?return= forgets the destination of an earlier,
    // abandoned visit. Coming back from a failed Google/Apple sign-in keeps it.
    const ret = searchParams.get('return');
    if (ret !== null || !oauthError) rememberReturnTo(ret);
    setReturnTo(peekReturnTo());
    if (oauthError) {
      setError(t('auth.oauth_provider_error', { defaultValue: 'No se completó el inicio de sesión con el proveedor. Intenta de nuevo.' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Capture ?ref=CODE on mount and persist it. The query param goes
  // first; if absent, fall back to whatever was already stashed
  // (e.g. from a prior /refer/[code] visit). Codes survive an OAuth
  // round-trip because sessionStorage persists across same-origin
  // redirects within the tab.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const fromQuery = new URLSearchParams(window.location.search).get('ref')?.trim().toUpperCase() ?? null;
    if (fromQuery) {
      try {
        sessionStorage.setItem(PENDING_REFERRAL_KEY, fromQuery);
      } catch { /* private mode / quota — non-fatal */ }
      setPendingReferralCode(fromQuery);
      return;
    }
    try {
      setPendingReferralCode(sessionStorage.getItem(PENDING_REFERRAL_KEY));
    } catch { /* ignore */ }
  }, []);

  // Apply a pending referral once the user has a session — an influencer /
  // channel code records the signup source, anything else goes through the
  // friend-referral path (referralService.applyInviteCode). Best-effort:
  // failure (invalid code, self-referral, already-applied) is logged
  // and the redirect proceeds anyway, so a bad code never blocks
  // login. The stored value is cleared either way.
  async function applyPendingReferralIfAny(uid: string) {
    let code: string | null = null;
    try {
      code = sessionStorage.getItem(PENDING_REFERRAL_KEY);
    } catch { return; }
    if (!code) return;
    try {
      await referralService.applyInviteCode(uid, code);
    } catch (err) {
      console.warn('[login] applyInviteCode failed:', err);
    } finally {
      try { sessionStorage.removeItem(PENDING_REFERRAL_KEY); } catch { /* ignore */ }
    }
  }

  // Redirect if already logged in — honoring a pending ?return= destination.
  useEffect(() => {
    if (!isLoading && isAuthenticated && !finishingSignIn) {
      router.replace(popReturnTo() ?? '/book');
    }
  }, [isLoading, isAuthenticated, finishingSignIn, router]);

  // Only a session hides the form. While the session is still being checked
  // the form shows: the check waits for the JavaScript, which on a slow phone
  // took seconds of "Cargando..." (TG-60).
  if (isAuthenticated) {
    return (
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-page)' }}>
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.9rem' }}>{t('loading')}</p>
      </main>
    );
  }

  // Apply referral + register device, then route by profile completeness
  // (parity con el guard de _layout móvil): sin full_name → /complete-profile.
  // OTP login always yields a phone, so verify-phone isn't needed here.
  async function routeAfterAuth(uid: string) {
    if (uid) await applyPendingReferralIfAny(uid);
    registerWebLoginDevice();
    try {
      const profile = await authService.getUserById(uid);
      if (!profile?.full_name) { router.push('/complete-profile'); return; }
    } catch { /* fall through to /book on lookup failure */ }
    router.push(popReturnTo() ?? '/book');
  }

  // A 429 from send-sms-otp (00705 caps): hold the resend for the server's wait, cleaned
  // (a broken or zero value gives 60 s, nothing waits more than a day), and say that wait.
  // The day cap can be almost 24 h, so "unos minutos" was wrong there.
  function showRateLimited(err: RateLimitError) {
    holdResend(otpResendSeconds(err.retryAfterSec));
    setSendBlocked(true);
    setError(otpWaitText(t, err));
  }

  // The number or its dial code changed: answers still out belong to the old number, and its
  // block does not hold the new one.
  function numberChanged() {
    sendGate.edit();
    setSendBlocked(false);
  }

  function changePhone(value: string) {
    setPhone(value);
    setOfferCode(false);
    setError(null);
    numberChanged();
  }

  async function handleSendOtp() {
    if (sendHeld) return;
    const valid = DEMO_MODE ? isValidDemoPhone(phone) : isValidContactPhone(phone);
    if (!valid) {
      setError(t(DEMO_MODE ? 'auth.invalid_phone' : 'errors.contact_phone_invalid'));
      return;
    }
    const normalized = DEMO_MODE ? normalizeDemoPhone(phone, dialCode) : normalizeContactPhone(phone);
    setNormalizedPhone(normalized);
    const ticket = sendGate.send();
    setLoading(true);
    setError(null);
    try {
      await authService.sendOTP(normalized);
      // The number was edited while this send was out: stay on the phone step for the new one.
      if (!sendGate.current(ticket)) return;
      setStep('otp');
      setCodeJustSent(true);
      setSendBlocked(false);
      holdResend(60);
    } catch (err) {
      if (isRateLimitError(err)) {
        // A prior code may still be valid (a resend repeats the live code, which lives up
        // to 30 min) — advance to the OTP step, which asks for the last code that arrived.
        // Null when the number changed while this send was out.
        if (sendGate.rateLimited(ticket, err.retryAfterSec, Date.now())) {
          // The cap for other countries is everybody's: most people who hit it never got a
          // code, so they stay here, where they can write a Cuban mobile.
          if (isForeignCodesUsedUp(err)) setOfferCode(true);
          else setStep('otp');
          setCodeJustSent(false);
          showRateLimited(err);
        }
      } else if (isSmsPausedError(err)) {
        // While login-code SMS are paused (00705). Not "use Google or Apple": for an
        // account made by phone that opens a new, empty account, which then asks
        // for the same paused SMS on verify-phone.
        setError(t('auth.sms_paused'));
      } else {
        setError(t('auth.send_otp_failed'));
      }
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(codeArg?: string) {
    const code = codeArg ?? otp;
    if (code.length < 6 || loading) return;
    setLoading(true);
    setFinishingSignIn(true);
    setError(null);
    try {
      const data = await authService.verifyOTP(normalizedPhone || normalizeContactPhone(phone), code);
      if (data?.error) throw new Error(data.error);
      const uid = data?.session?.user?.id as string | undefined;
      if (uid) await routeAfterAuth(uid);
      else router.push(popReturnTo() ?? '/book');
    } catch (err) {
      setFinishingSignIn(false);
      // Distinguish "expired" from "wrong digits" via the EF's stable reason code
      // (set by authService.verifyOTP) instead of a blanket "invalid" message.
      const reason = (err as { code?: string } | null)?.code;
      setError(
        reason === 'expired'
          ? t('auth.otp_expired', { defaultValue: 'El código expiró. Pide uno nuevo.' })
          : reason === 'too_many_attempts'
            ? t('auth.otp_too_many', { defaultValue: 'Demasiados intentos. Pide un código nuevo.' })
            : reason === 'account_blocked'
              ? t('auth.account_blocked')
              : t('auth.invalid_otp'),
      );
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (resendCounting) return;
    // Clears a wait or paused-SMS message from an earlier try before sending.
    setError(null);
    const ticket = sendGate.send();
    try {
      await authService.sendOTP(normalizedPhone || normalizeContactPhone(phone));
      // "Cambiar número" was tapped while this resend was out: it belongs to the old number.
      if (!sendGate.current(ticket)) return;
      setCodeJustSent(true);
      setSendBlocked(false);
      holdResend(60);
      // Inline confirmation (parity con el toast "Código reenviado" móvil).
      setResendConfirm(true);
      setTimeout(() => setResendConfirm(false), 3000);
    } catch (err) {
      if (isRateLimitError(err)) {
        if (sendGate.rateLimited(ticket, err.retryAfterSec, Date.now())) showRateLimited(err);
      } else if (isSmsPausedError(err)) {
        setError(t('auth.sms_paused_resend'));
      } else {
        setError(t('auth.send_otp_failed'));
      }
      console.error(err);
    }
  }

  async function handleGoogleLogin() {
    setLoading(true);
    setError(null);
    try {
      markLoginStarted();
      const supabase = getSupabaseClient();
      const { error: googleError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          queryParams: { access_type: 'offline', prompt: 'consent' },
        },
      });
      if (googleError) throw googleError;
    } catch (err) {
      setError(t('auth.google_login_failed'));
      console.error(err);
      setLoading(false);
    }
  }

  async function handleAppleLogin() {
    setLoading(true);
    setError(null);
    try {
      markLoginStarted();
      const supabase = getSupabaseClient();
      const { error: appleError } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (appleError) throw appleError;
    } catch (err) {
      setError(t('auth.apple_login_failed'));
      console.error(err);
      setLoading(false);
    }
  }

  const btnStyle = (enabled: boolean) => ({
    width: '100%',
    padding: '0.875rem',
    borderRadius: 'var(--radius-md)',
    border: 'none',
    background: enabled ? 'var(--primary)' : 'var(--border)',
    color: enabled ? 'var(--on-primary)' : 'var(--text-tertiary)',
    fontSize: 'var(--text-lg)',
    fontWeight: 600 as const,
    fontFamily: 'inherit' as const,
    cursor: enabled ? 'pointer' : ('not-allowed' as const),
    transition: 'all var(--transition-fast)' as const,
  });

  const socialBtnStyle = {
    width: '100%',
    padding: '0.875rem',
    borderRadius: 'var(--radius-md)',
    border: '1px solid var(--border)',
    background: 'var(--bg-card)',
    color: 'var(--text-primary)',
    fontSize: 'var(--text-md)',
    fontWeight: 500 as const,
    fontFamily: 'inherit' as const,
    cursor: 'pointer' as const,
    display: 'flex' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: '0.5rem',
    transition: 'all var(--transition-fast)' as const,
  };

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '2rem',
        background: 'var(--bg-page)',
      }}
    >
      <div style={{ maxWidth: 400, width: '100%' }}>
        {/* Brand */}
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{ fontSize: '2.5rem', fontWeight: 800, lineHeight: 1.2 }}>
            <Wordmark />
          </div>
          <h1 style={{ color: 'var(--text-tertiary)', fontSize: '0.9rem', fontWeight: 400, margin: '0.5rem 0 0' }}>
            {t(loginSubtitleKey(returnTo))}
          </h1>
        </div>

        {/* Social Login Buttons */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
          <button onClick={handleGoogleLogin} disabled={loading} style={socialBtnStyle}>
            <svg width="18" height="18" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            {t('auth.continue_with_google')}
          </button>

          {APPLE_SIGN_IN_ENABLED && (
          <button onClick={handleAppleLogin} disabled={loading} style={socialBtnStyle}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z"/>
            </svg>
            {t('auth.continue_with_apple')}
          </button>
          )}
        </div>

        {/* Divider */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
          <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
          <span style={{ color: 'var(--text-tertiary)', fontSize: '0.8rem' }}>{t('auth.or_with_phone')}</span>
          <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
        </div>

        {step === 'phone' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label htmlFor="login-phone" style={{ display: 'block', fontSize: '0.875rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                {t('auth.phone_label')}
              </label>
              {DEMO_MODE ? (
                // Demo mode: dial-code picker (CU/BR) + local number, mirroring
                // the client login so QA from abroad (e.g. Brasil) can sign in.
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <select
                    value={dialCode}
                    onChange={(e) => { setDialCode(e.target.value); numberChanged(); }}
                    className="input-base"
                    style={{ width: 'auto', fontSize: '1rem', fontWeight: 600 }}
                    aria-label={t('auth.dial_code', { defaultValue: 'Código de país' })}
                  >
                    {DEMO_DIAL_CODES.map((d) => (
                      <option key={d.code} value={d.code}>{d.emoji} {d.code}</option>
                    ))}
                  </select>
                  <input
                    id="login-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => changePhone(e.target.value)}
                    placeholder="999999999"
                    className="input-base"
                    style={{ flex: 1, fontSize: '1.125rem', letterSpacing: '0.05em' }}
                  />
                </div>
              ) : (
                <>
                  <input
                    id="login-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => changePhone(e.target.value)}
                    placeholder={tw('phone_field.placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
                    className="input-base"
                    aria-describedby="login-phone-hint"
                    style={{ fontSize: '1.125rem', letterSpacing: '0.05em' }}
                  />
                  <p id="login-phone-hint" style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', lineHeight: 1.5, margin: '0.5rem 0 0' }}>
                    {t('auth.phone_abroad_login_hint')}
                  </p>
                </>
              )}
            </div>
            {/* Never off because of what the number says: a tap says what is wrong with it.
                Off only while a 429 for this same number holds it. */}
            <button onClick={handleSendOtp} disabled={loading || sendHeld} style={btnStyle(!loading && !sendHeld)}>
              {loading
                ? t('auth.sending')
                : sendHeld
                  ? `${t('auth.send_code')} (${formatOtpCountdown(resendTimer)})`
                  : t('auth.send_code')}
            </button>
            {offerCode && (
              <button
                type="button"
                onClick={() => { setStep('otp'); setError(null); }}
                disabled={loading}
                style={{ background: 'none', border: 'none', color: 'var(--primary-text)', cursor: 'pointer', fontSize: '0.875rem', textAlign: 'center', fontFamily: 'inherit' }}
              >
                {t('auth.have_code_enter_it')}
              </button>
            )}

            {/* Legal notice (parity con el aviso de términos del login móvil). */}
            <p style={{ color: 'var(--text-tertiary)', fontSize: '0.78rem', textAlign: 'center', lineHeight: 1.5, margin: 0 }}>
              {t('auth.terms_notice', { defaultValue: 'Al continuar, aceptas nuestros' })}{' '}
              <Link href="/terms" style={{ color: 'var(--primary-text)', textDecoration: 'underline' }}>
                {t('auth.terms_link', { defaultValue: 'Términos de Servicio' })}
              </Link>{' '}
              {t('auth.and', { defaultValue: 'y' })}{' '}
              <Link href="/privacy" style={{ color: 'var(--primary-text)', textDecoration: 'underline' }}>
                {t('auth.privacy_link', { defaultValue: 'Política de Privacidad' })}
              </Link>
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* otp_sent_to is the prefix without {{phone}}; we render
                the phone as a separate <strong> sibling so the visual
                anchor (bold number) survives translation without
                pulling in the heavier Trans component. */}
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', textAlign: 'center' }}>
              {codeJustSent ? (
                <>
                  {t('auth.otp_sent_to')} <strong>{formatPhoneForDisplay(normalizedPhone)}</strong>
                </>
              ) : (
                // After a 429 nothing was sent just now. "El último": an older SMS can carry a
                // code that was replaced (00705), and only the newest one is checked.
                t('auth.otp_subtitle_existing_code', { phone: formatPhoneForDisplay(normalizedPhone) })
              )}
            </p>
            <input
              type="text"
              inputMode="numeric"
              value={otp}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                setOtp(v);
                // Clear stale error as the user retypes (parity con verify-otp móvil).
                if (error) setError(null);
                // Auto-submit when the 6th digit lands (parity con verify-otp móvil).
                if (v.length === 6 && !loading) handleVerifyOtp(v);
              }}
              placeholder="000000"
              maxLength={6}
              autoFocus
              aria-label={t('otp_code', { defaultValue: 'Código de verificación' })}
              className="input-base"
              style={{ fontSize: '1.5rem', textAlign: 'center', letterSpacing: '0.3em' }}
            />
            <button
              onClick={() => handleVerifyOtp()}
              disabled={otp.length < 6 || loading}
              style={btnStyle(otp.length === 6 && !loading)}
            >
              {loading ? t('auth.verifying') : t('auth.verify')}
            </button>
            <button
              type="button"
              onClick={handleResend}
              disabled={resendCounting}
              style={{
                background: 'none',
                border: 'none',
                color: resendCounting ? 'var(--text-tertiary)' : 'var(--primary-text)',
                cursor: resendCounting ? 'default' : 'pointer',
                fontSize: '0.875rem',
                textAlign: 'center',
              }}
            >
              {resendCounting
                ? `${t('auth.resend_code', { defaultValue: 'Reenviar código' })} (${formatOtpCountdown(resendTimer)})`
                : t('auth.resend_code', { defaultValue: 'Reenviar código' })}
            </button>
            {resendConfirm && (
              <p style={{ color: 'var(--success, #16a34a)', fontSize: '0.8rem', textAlign: 'center', margin: 0 }}>
                {t('auth.resend_success_body', { defaultValue: 'Revisa los mensajes del teléfono.' })}
              </p>
            )}
            <button
              type="button"
              onClick={() => { setStep('phone'); setOtp(''); setError(null); sendGate.edit(); }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--primary-text)',
                cursor: 'pointer',
                fontSize: '0.875rem',
                textAlign: 'center',
              }}
            >
              ← {t('auth.change_number')}
            </button>
          </div>
        )}

        {error && (
          <p role="alert" aria-live="assertive" style={{ color: 'var(--error)', fontSize: '0.875rem', textAlign: 'center', marginTop: '1rem' }}>
            {error}
          </p>
        )}

        <div style={{ textAlign: 'center', marginTop: '2rem' }}>
          <Link href="/" style={{ color: 'var(--text-tertiary)', fontSize: '0.8rem', textDecoration: 'none' }}>
            ← {t('auth.back_to_home')}
          </Link>
        </div>
      </div>
    </main>
  );
}
