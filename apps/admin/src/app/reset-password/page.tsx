'use client';

import { useCallback, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import type { Session } from '@supabase/supabase-js';
import { Check, Circle, CircleCheck, MailCheck, ShieldCheck } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { createBrowserClient } from '@/lib/supabase-server';
import {
  AuthAlert,
  AuthShell,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  PasswordField,
  Spinner,
} from '@/components/auth/AuthShell';
import { authErrorKey, type AuthErrorKey } from '@/components/auth/authErrors';
import {
  clearPasswordRecovery,
  isRecoverySession,
  markPasswordRecovery,
  watchPasswordRecovery,
} from '@/lib/passwordRecovery';

// BUG-198: admin password policy. NIST SP 800-63B leans away from
// strict character-class rules, but for a high-privilege admin panel
// we keep them as a low-cost guard against trivial brute-force/lookup.
// Length is the highest-leverage knob — bumped from 8 to 12.
const PASSWORD_POLICY = {
  minLength: 12,
  requireUppercase: true,
  requireLowercase: true,
  requireDigit: true,
  requireSpecial: true,
};

type PolicyRule = 'policy_min_length' | 'policy_upper' | 'policy_lower' | 'policy_digit' | 'policy_special';

interface PasswordCheck {
  ok: boolean;
  rule: PolicyRule;
}

function evaluatePassword(pw: string): PasswordCheck[] {
  return [
    { ok: pw.length >= PASSWORD_POLICY.minLength, rule: 'policy_min_length' },
    { ok: /[A-Z]/.test(pw), rule: 'policy_upper' },
    { ok: /[a-z]/.test(pw), rule: 'policy_lower' },
    { ok: /\d/.test(pw), rule: 'policy_digit' },
    { ok: /[^A-Za-z0-9]/.test(pw), rule: 'policy_special' },
  ];
}

/** What the page says: a Supabase answer (auth_errors.*) or one of its own checks. */
type ResetError =
  | AuthErrorKey
  | 'reset_password.error_no_session'
  | 'reset_password.error_policy'
  | 'reset_password.error_mismatch';

const ERROR_ID = 'reset-error';

/** The account's real address, or '' (phone accounts carry a phone_<n>@tricigo.app one). */
function mailableAddress(session: Session | null): string {
  const email = session?.user?.email?.trim() ?? '';
  return email && !/@tricigo\.app$/i.test(email) ? email : '';
}

/**
 * 'form': no session yet (the link may still be arriving) or the session the reset link
 * opened. 'needs_link': a session that did not come from a reset link in this tab: it
 * cannot change the password here without proving the address again (TG-121).
 */
type Mode = 'form' | 'needs_link';
const POLICY_ID = 'reset-policy';

export default function ResetPasswordPage() {
  const { t } = useTranslation('admin');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [error, setError] = useState<ResetError | null>(null);
  const [success, setSuccess] = useState(false);
  const [mode, setMode] = useState<Mode>('form');
  const [account, setAccount] = useState('');
  const [linkState, setLinkState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [linkError, setLinkError] = useState<AuthErrorKey | null>(null);
  const supabaseRef = useRef(createBrowserClient());

  const checks = evaluatePassword(newPassword);
  const allChecksPass = checks.every((c) => c.ok);

  /** Decides the mode from a session: only the one a reset link opened keeps the form. */
  const evaluate = useCallback((session: Session | null) => {
    if (!session || isRecoverySession(session)) {
      setMode('form');
      return;
    }
    setAccount(mailableAddress(session));
    setMode('needs_link');
  }, []);

  useEffect(() => {
    const supabase = supabaseRef.current;
    // createBrowserClient already did this; again in case the page got another client.
    watchPasswordRecovery(supabase);
    // INITIAL_SESSION arrives once the client finished reading the link, so the
    // first answer already knows whether this is the recovery session.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        markPasswordRecovery(session);
        setMode('form');
        return;
      }
      evaluate(session);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [evaluate]);

  const sendLink = async () => {
    if (loadingRef.current || !account) return;
    loadingRef.current = true;
    setLinkState('sending');
    setLinkError(null);
    try {
      const { error: resetError } = await supabaseRef.current.auth.resetPasswordForEmail(account, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (resetError) {
        setLinkError(authErrorKey(resetError, 'reset_request'));
        setLinkState('idle');
        return;
      }
      setLinkState('sent');
    } catch (err) {
      setLinkError(authErrorKey(err, 'reset_request'));
      setLinkState('idle');
    } finally {
      loadingRef.current = false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loadingRef.current) return;
    setError(null);

    if (!allChecksPass) {
      setError('reset_password.error_policy');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('reset_password.error_mismatch');
      return;
    }

    loadingRef.current = true;
    setLoading(true);

    try {
      const supabase = supabaseRef.current;

      // Checked again now, not only when the page opened: the session may have changed.
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setError('reset_password.error_no_session');
        return;
      }
      if (!isRecoverySession(session)) {
        evaluate(session);
        return;
      }

      // Phone logins (verify-otp) keep a password the person chose only when it is marked.
      // The mark goes first: a mark without a new password only sends phone logins to the
      // magic link, while a new password without the mark is overwritten on the next one.
      const { data: marked, error: markError } = await supabase
        .from('users')
        .update({ password_set_at: new Date().toISOString() })
        .eq('id', session.user.id)
        .select('id');
      if (markError || !marked?.length) {
        console.warn('[reset-password] password_set_at not saved:', markError?.message ?? 'no row updated');
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (updateError) {
        setError(authErrorKey(updateError, 'password_update'));
        return;
      }

      // Sign out after password update so they log in fresh.
      // `scope: 'global'` is DELIBERATE here (and explicit so a future
      // sweep toward 'local' doesn't silently weaken it): after a password
      // change, any session still held by whoever knew the old password
      // must die too.
      await supabase.auth.signOut({ scope: 'global' });
      clearPasswordRecovery();
      setSuccess(true);
    } catch (err) {
      setError(authErrorKey(err, 'password_update'));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  const goToLogin = (
    <Link href="/login" className={BUTTON_QUIET}>
      {t('reset_password.go_to_login')}
    </Link>
  );

  if (success) {
    return (
      <AuthShell
        icon={<CircleCheck className="h-6 w-6" aria-hidden="true" />}
        title={t('reset_password.success_title')}
        description={<p role="status">{t('reset_password.success_message')}</p>}
      >
        <Link href="/login" className={BUTTON_PRIMARY}>
          {t('reset_password.go_to_login')}
        </Link>
      </AuthShell>
    );
  }

  if (mode === 'needs_link') {
    if (linkState === 'sent') {
      return (
        <AuthShell
          icon={<MailCheck className="h-6 w-6" aria-hidden="true" />}
          title={t('forgot_password.success_title')}
          description={<p role="status">{t('reset_password.link_sent', { email: account })}</p>}
        >
          <Link href="/" className={BUTTON_QUIET}>
            {t('reset_password.back_to_panel')}
          </Link>
        </AuthShell>
      );
    }
    return (
      <AuthShell
        icon={<ShieldCheck className="h-6 w-6" aria-hidden="true" />}
        title={t('reset_password.needs_link_title')}
        description={
          account
            ? t('reset_password.needs_link', { email: account })
            : t('reset_password.needs_link_no_email')
        }
      >
        {linkError && <AuthAlert>{t(linkError)}</AuthAlert>}
        {account && (
          <button
            type="button"
            onClick={() => void sendLink()}
            disabled={linkState === 'sending'}
            aria-busy={linkState === 'sending' || undefined}
            className={BUTTON_PRIMARY}
          >
            {linkState === 'sending' && <Spinner />}
            {linkState === 'sending' ? t('reset_password.sending_link') : t('reset_password.send_link')}
          </button>
        )}
        <Link href="/" className={BUTTON_QUIET}>
          {t('reset_password.back_to_panel')}
        </Link>
      </AuthShell>
    );
  }

  const linkGone = error === 'reset_password.error_no_session' || error === 'auth_errors.reset_link_expired';
  const passwordInvalid =
    error === 'reset_password.error_policy' ||
    error === 'auth_errors.weak_password' ||
    error === 'auth_errors.same_password';
  const describedBy = [POLICY_ID, error ? ERROR_ID : null].filter(Boolean).join(' ');

  return (
    <AuthShell title={t('reset_password.title')} description={t('reset_password.description')}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <PasswordField
          id="newPassword"
          name="new-password"
          label={t('reset_password.new_password_label')}
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          minLength={PASSWORD_POLICY.minLength}
          invalid={passwordInvalid}
          aria-describedby={describedBy}
        />

        <PasswordField
          id="confirmPassword"
          name="confirm-password"
          label={t('reset_password.confirm_password_label')}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          minLength={PASSWORD_POLICY.minLength}
          invalid={error === 'reset_password.error_mismatch'}
          aria-describedby={error ? ERROR_ID : undefined}
        />

        <div id={POLICY_ID} className="rounded-xl border border-line bg-surface px-3.5 py-3">
          <p className="text-xs font-semibold text-ink">{t('reset_password.policy_title')}</p>
          <ul className="mt-2 space-y-1.5 text-sm">
            {checks.map((c) => (
              <li
                key={c.rule}
                className={`flex items-center gap-2 ${c.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-muted'}`}
              >
                {c.ok ? (
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Circle className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                {t(`reset_password.${c.rule}`, { min: PASSWORD_POLICY.minLength })}
              </li>
            ))}
          </ul>
        </div>

        {error && (
          <AuthAlert id={ERROR_ID}>
            {t(error)}
            {linkGone && (
              <>
                {' '}
                <Link href="/forgot-password" className="font-semibold underline underline-offset-4">
                  {t('reset_password.request_new_link')}
                </Link>
              </>
            )}
          </AuthAlert>
        )}

        <button type="submit" disabled={loading} aria-busy={loading || undefined} className={BUTTON_PRIMARY}>
          {loading && <Spinner />}
          {loading ? t('reset_password.resetting') : t('reset_password.reset_button')}
        </button>
      </form>
      {goToLogin}
    </AuthShell>
  );
}
