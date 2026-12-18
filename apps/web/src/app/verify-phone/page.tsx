'use client';

/**
 * Verify-phone (web) — parity con apps/client/app/(auth)/verify-phone.
 * Links a phone number to an OAuth (Google/Apple) account that has none, so
 * the rider is reachable during the trip + emergencies. Reached from the
 * callback routing and the session guard.
 */
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { authService, getSupabaseClient, isRateLimitError, isSmsPausedError } from '@tricigo/api';
import {
  createOtpSendGate,
  formatOtpCountdown,
  hasOwnCountryCode,
  isValidContactPhone,
  normalizeContactPhone,
  otpCountdownLeft,
  otpResendSeconds,
  startOtpCountdown,
  tickOtpCountdown,
  withoutCubanCode,
  formatPhoneForDisplay,
} from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { useAuth } from '../providers';
import { otpWaitText } from '@/lib/otpWaitText';
import { loginHref, peekReturnTo, pendingProfileStep, popReturnTo } from '@/lib/loginReturn';
import { DEMO_MODE, DEMO_DIAL_CODES, isValidDemoPhone, normalizeDemoPhone } from '@/config/demo';

type Step = 'phone' | 'otp';

export default function VerifyPhonePage() {
  const router = useRouter();
  const { t } = useTranslation('common');
  const { t: tw } = useTranslation('web');
  const { user, isLoading, isAuthenticated, signOut } = useAuth();

  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [dialCode, setDialCode] = useState<string>(DEMO_MODE ? DEMO_DIAL_CODES[0]!.code : '+53');
  const [otp, setOtp] = useState('');
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The send and resend buttons count down to a deadline, not by ticks (as on /login): a
  // background tab runs its timers late, and after a 429 the wait can be hours, so a counter
  // that lost one second per tick came back still holding the send (Codex review of #1441, R3).
  // Time that passed counts; a clock set back moves the deadline back with it.
  const [countdown, setCountdown] = useState(() => startOtpCountdown(0, Date.now()));
  const resendTimer = otpCountdownLeft(countdown);
  const counting = resendTimer > 0;
  const holdResend = (sec: number) => setCountdown(startOtpCountdown(sec, Date.now()));
  // After a 429 the number gets no new code for a while, but one from an earlier
  // send can still be valid: offer the code step, as the login does.
  const [offerCode, setOfferCode] = useState(false);
  // Ties each answer of the code send to the number on screen. The field stays editable while a
  // send is out: a late answer for the old number must not show its message, its offer or its
  // wait for the new one (same gate as the logins).
  const [sendGate] = useState(createOtpSendGate);
  // True after a 429 for the number on screen: "Enviar código" stays off until the server's
  // wait ends, as "Reenviar código" does on the code step, and as in the login. Editing the
  // number or its dial code turns it back on.
  const [sendBlocked, setSendBlocked] = useState(false);
  const sendHeld = sendBlocked && counting;
  // The form waits for the profile: an account that has its phone never sees it.
  const [needsPhone, setNeedsPhone] = useState(false);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) router.replace(loginHref(peekReturnTo()));
  }, [isLoading, isAuthenticated, router]);

  // users.phone, what the session guard in providers also reads: deciding by
  // anything else could bounce the person between the two pages.
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    authService.getUserById(user.id).then((profile) => {
      if (cancelled) return;
      if (profile?.phone) router.replace(pendingProfileStep(profile) ?? popReturnTo() ?? '/book');
      else setNeedsPhone(true);
    }).catch(() => { if (!cancelled) setNeedsPhone(true); });
    return () => { cancelled = true; };
  }, [user?.id, router]);

  // One tick a second while it runs; each tick reads the clock, so the first one after the tab
  // wakes up already shows what is left.
  useEffect(() => {
    if (!counting) return;
    const id = setInterval(() => setCountdown((c) => tickOtpCountdown(c, Date.now())), 1000);
    return () => clearInterval(id);
  }, [counting]);

  function changePhone(value: string) {
    // A pasted or autofilled number can bring its own +53.
    setPhone(DEMO_MODE ? value : withoutCubanCode(value));
    setOfferCode(false);
    setError(null);
    numberChanged();
  }

  // The number or its dial code changed: answers still out belong to the old number, and its
  // block does not hold the new one.
  function numberChanged() {
    sendGate.edit();
    setSendBlocked(false);
  }

  async function handleSendCode() {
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
      await authService.linkPhone(normalized);
      // The number was edited while this send was out: stay on the number for the new one.
      if (!sendGate.current(ticket)) return;
      setStep('otp');
      setSendBlocked(false);
      holdResend(60);
    } catch (err) {
      if (!sendGate.current(ticket)) return;
      if (isRateLimitError(err)) {
        holdResend(otpResendSeconds(err.retryAfterSec));
        setSendBlocked(true);
        setOfferCode(true);
        setError(otpWaitText(t, err));
      } else {
        setError(isSmsPausedError(err) ? t('auth.sms_paused') : t('errors.generic', { defaultValue: 'Algo salió mal. Inténtalo de nuevo.' }));
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify(codeArg?: string) {
    const code = codeArg ?? otp;
    if (code.length < 6 || loading) return;
    setLoading(true);
    setError(null);
    try {
      await authService.verifyPhoneLink(normalizedPhone, code);
      let uid = user?.id;
      if (!uid) {
        const session = await getSupabaseClient().auth.getSession();
        uid = session.data.session?.user?.id;
      }
      if (uid) {
        const updated = await authService.updateProfile(uid, { phone: normalizedPhone });
        if (!updated?.full_name) { router.push('/complete-profile'); return; }
      }
      router.push(popReturnTo() ?? '/book');
    } catch (err) {
      // Surface the EF's stable error code (set by verifyPhoneLink): a phone
      // that already belongs to another account (typical OTP-then-Google case)
      // must NOT read as "wrong code" — point the user back to phone login.
      const c = (err as { code?: string } | null)?.code;
      setError(
        c === 'PHONE_TAKEN'
          ? t('auth.phone_taken_existing_account', { defaultValue: 'Este número ya tiene una cuenta TriciGo. Cierra sesión e inicia con tu teléfono.' })
          : c === 'INVALID_CODE'
            ? t('auth.invalid_otp', { defaultValue: 'Código incorrecto. Intenta de nuevo.' })
            : t('errors.generic', { defaultValue: 'Algo salió mal. Inténtalo de nuevo.' }),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (counting) return;
    setError(null);
    const ticket = sendGate.send();
    try {
      await authService.linkPhone(normalizedPhone || normalizeContactPhone(phone));
      // "Cambiar número" was tapped while this resend was out: it belongs to the old number.
      if (!sendGate.current(ticket)) return;
      setSendBlocked(false);
      holdResend(60);
    } catch (err) {
      if (!sendGate.current(ticket)) return;
      if (isRateLimitError(err)) {
        holdResend(otpResendSeconds(err.retryAfterSec));
        setSendBlocked(true);
        setError(otpWaitText(t, err));
      } else {
        setError(isSmsPausedError(err) ? t('auth.sms_paused_resend') : t('errors.generic', { defaultValue: 'Algo salió mal. Inténtalo de nuevo.' }));
      }
    }
  }

  // Escape hatch — parity with the móvil SwitchAccountFooter. A user who signed
  // in with the wrong account (or whose phone already belongs to another
  // account) can sign out and start over from /login instead of being stuck.
  async function handleSwitchAccount() {
    try {
      await signOut();
    } finally {
      router.push(loginHref(peekReturnTo()));
    }
  }

  const btnStyle = (enabled: boolean) => ({
    width: '100%', padding: '0.875rem', borderRadius: 'var(--radius-md)', border: 'none',
    background: enabled ? 'var(--primary)' : 'var(--border)', color: enabled ? 'var(--on-primary)' : 'var(--text-tertiary)',
    fontSize: '1rem', fontWeight: 600 as const, fontFamily: 'inherit' as const,
    cursor: enabled ? 'pointer' : ('not-allowed' as const),
  });

  if (!needsPhone) {
    return (
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-page)' }}>
        <p style={{ color: 'var(--text-tertiary)', fontSize: '0.9rem' }}>{t('loading')}</p>
      </main>
    );
  }

  return (
    <main style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', background: 'var(--bg-page)' }}>
      <div style={{ maxWidth: 400, width: '100%' }}>
        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--primary-alpha-10, rgba(255,77,0,0.08))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: '0.75rem' }}>
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.7 2.34a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.74-1.74a2 2 0 0 1 2.11-.45c.74.34 1.53.57 2.34.7A2 2 0 0 1 22 16.92z" /></svg>
          </div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>
            {step === 'phone'
              ? t('auth.verify_phone_title', { defaultValue: 'Verifica tu teléfono' })
              : t('auth.otp_title', { defaultValue: 'Verificación' })}
          </h1>
          <p style={{ color: 'var(--text-tertiary)', fontSize: '0.9rem', marginTop: '0.5rem' }}>
            {step === 'phone'
              ? t('auth.verify_phone_subtitle', { defaultValue: 'Necesitamos tu número para contactarte durante el viaje y para emergencias' })
              : `${t('auth.otp_sent_to', { defaultValue: 'Enviamos un código a' })} ${formatPhoneForDisplay(normalizedPhone)}`}
          </p>
        </div>

        {step === 'phone' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {DEMO_MODE ? (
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
                  type="tel"
                  value={phone}
                  onChange={(e) => changePhone(e.target.value)}
                  placeholder="999999999"
                  className="input-base"
                  autoFocus
                  style={{ flex: 1, fontSize: '1.125rem', letterSpacing: '0.05em' }}
                />
              </div>
            ) : (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  {!hasOwnCountryCode(phone) && <span style={{ fontSize: '1.125rem', fontWeight: 600 }}>+53</span>}
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => changePhone(e.target.value)}
                    placeholder={tw('phone_field.placeholder_local', { defaultValue: '5XXXXXXX o 6XXXXXXX' })}
                    aria-label={t('auth.phone_label')}
                    aria-describedby={hasOwnCountryCode(phone) ? 'verify-phone-hint' : undefined}
                    className="input-base"
                    autoFocus
                    style={{ flex: 1, minWidth: 0, fontSize: '1.125rem', letterSpacing: '0.05em' }}
                  />
                </div>
                {hasOwnCountryCode(phone) && (
                  <p id="verify-phone-hint" style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', lineHeight: 1.5, margin: '0.5rem 0 0' }}>
                    {t('auth.phone_abroad_hint')}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => changePhone(hasOwnCountryCode(phone) ? '' : '+')}
                  style={{ background: 'none', border: 'none', padding: '0.5rem 0', color: 'var(--primary-text)', cursor: 'pointer', fontSize: '0.875rem', fontFamily: 'inherit' }}
                >
                  {t(hasOwnCountryCode(phone) ? 'auth.phone_use_cuban' : 'auth.phone_use_abroad')}
                </button>
              </div>
            )}
            {error && <p role="alert" style={{ color: 'var(--error)', fontSize: '0.875rem', textAlign: 'center' }}>{error}</p>}
            {/* Off only while a 429 for this same number holds it. */}
            <button onClick={handleSendCode} disabled={loading || sendHeld} style={btnStyle(!loading && !sendHeld)}>
              {loading
                ? t('auth.sending', { defaultValue: 'Enviando...' })
                : sendHeld
                  ? `${t('auth.send_code', { defaultValue: 'Enviar código' })} (${formatOtpCountdown(resendTimer)})`
                  : t('auth.send_code', { defaultValue: 'Enviar código' })}
            </button>
            {offerCode && (
              <button
                type="button"
                onClick={() => { setStep('otp'); setError(null); }}
                disabled={loading}
                style={{ background: 'none', border: 'none', color: 'var(--primary-text)', cursor: 'pointer', fontSize: '0.875rem', fontFamily: 'inherit' }}
              >
                {t('auth.have_code_enter_it')}
              </button>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="text"
              inputMode="numeric"
              value={otp}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                setOtp(v);
                if (v.length === 6 && !loading) handleVerify(v);
              }}
              placeholder="000000"
              maxLength={6}
              autoFocus
              className="input-base"
              style={{ fontSize: '1.5rem', textAlign: 'center', letterSpacing: '0.3em' }}
            />
            {error && <p role="alert" style={{ color: 'var(--error)', fontSize: '0.875rem', textAlign: 'center' }}>{error}</p>}
            <button onClick={() => handleVerify()} disabled={otp.length < 6 || loading} style={btnStyle(otp.length === 6 && !loading)}>
              {loading ? t('auth.verifying', { defaultValue: 'Verificando...' }) : t('auth.verify', { defaultValue: 'Verificar' })}
            </button>
            <button
              type="button"
              onClick={handleResend}
              disabled={resendTimer > 0}
              style={{ background: 'none', border: 'none', color: resendTimer > 0 ? 'var(--text-tertiary)' : 'var(--primary-text)', cursor: resendTimer > 0 ? 'default' : 'pointer', fontSize: '0.875rem' }}
            >
              {resendTimer > 0
                ? `${t('auth.resend_code', { defaultValue: 'Reenviar código' })} (${formatOtpCountdown(resendTimer)})`
                : t('auth.resend_code', { defaultValue: 'Reenviar código' })}
            </button>
            <button
              type="button"
              onClick={() => { setStep('phone'); setOtp(''); setError(null); sendGate.edit(); }}
              style={{ background: 'none', border: 'none', color: 'var(--primary-text)', cursor: 'pointer', fontSize: '0.875rem' }}
            >
              ← {t('auth.change_phone', { defaultValue: 'Cambiar número' })}
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleSwitchAccount}
          style={{ display: 'block', width: '100%', marginTop: '1.5rem', background: 'none', border: 'none', color: 'var(--text-tertiary)', cursor: 'pointer', fontSize: '0.875rem', textAlign: 'center', fontFamily: 'inherit' }}
        >
          {t('auth.switch_account_prompt', { defaultValue: '¿Cuenta equivocada? Cerrar sesión' })}
        </button>
      </div>
    </main>
  );
}
