'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Check, Circle, CircleCheck } from 'lucide-react';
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
const POLICY_ID = 'reset-policy';

export default function ResetPasswordPage() {
  const { t } = useTranslation('admin');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [error, setError] = useState<ResetError | null>(null);
  const [success, setSuccess] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const supabaseRef = useRef(createBrowserClient());

  const checks = evaluatePassword(newPassword);
  const allChecksPass = checks.every((c) => c.ok);

  useEffect(() => {
    const supabase = supabaseRef.current;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setHasSession(true);
      }
    });

    // Also check if session already exists (e.g., page refreshed after token was consumed)
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) setHasSession(true);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loadingRef.current) return;
    setError(null);

    if (!hasSession) {
      setError('reset_password.error_no_session');
      return;
    }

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

      // Phone logins (verify-otp) keep a password the person chose only when it is marked.
      // The mark goes first: a mark without a new password only sends phone logins to the
      // magic link, while a new password without the mark is overwritten on the next one.
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const { data: marked, error: markError } = await supabase
          .from('users')
          .update({ password_set_at: new Date().toISOString() })
          .eq('id', session.user.id)
          .select('id');
        if (markError || !marked?.length) {
          console.warn('[reset-password] password_set_at not saved:', markError?.message ?? 'no row updated');
        }
      } else {
        console.warn('[reset-password] password_set_at not saved: no session');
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
