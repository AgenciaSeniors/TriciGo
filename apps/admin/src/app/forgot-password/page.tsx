'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, MailCheck } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { createBrowserClient } from '@/lib/supabase-server';
import {
  AuthAlert,
  AuthShell,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  INPUT,
  LABEL,
  Spinner,
  inputBorder,
} from '@/components/auth/AuthShell';
import { authErrorKey, type AuthErrorKey } from '@/components/auth/authErrors';

const ERROR_ID = 'forgot-error';

export default function ForgotPasswordPage() {
  const { t } = useTranslation('admin');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [error, setError] = useState<AuthErrorKey | null>(null);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const supabase = createBrowserClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email,
        { redirectTo: `${window.location.origin}/reset-password` },
      );

      if (resetError) {
        setError(authErrorKey(resetError, 'reset_request'));
        return;
      }

      setSent(true);
    } catch (err) {
      setError(authErrorKey(err, 'reset_request'));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  const backToLogin = (
    <Link href="/login" className={`${BUTTON_QUIET} gap-2`}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {t('forgot_password.back_to_login')}
    </Link>
  );

  if (sent) {
    return (
      <AuthShell
        icon={<MailCheck className="h-6 w-6" aria-hidden="true" />}
        title={t('forgot_password.success_title')}
        description={<p role="status">{t('forgot_password.success_message', { email })}</p>}
      >
        {backToLogin}
      </AuthShell>
    );
  }

  const invalid = error === 'auth_errors.invalid_email';

  return (
    <AuthShell title={t('forgot_password.title')} description={t('forgot_password.description')}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label htmlFor="email" className={LABEL}>
            {t('forgot_password.email_label')}
          </label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            aria-invalid={invalid || undefined}
            aria-describedby={error ? ERROR_ID : undefined}
            className={`${INPUT} ${inputBorder(invalid)} mt-1.5`}
            placeholder={t('forgot_password.email_placeholder')}
          />
        </div>

        {error && <AuthAlert id={ERROR_ID}>{t(error)}</AuthAlert>}

        <button type="submit" disabled={loading} aria-busy={loading || undefined} className={BUTTON_PRIMARY}>
          {loading && <Spinner />}
          {loading ? t('forgot_password.sending') : t('forgot_password.send_link')}
        </button>
      </form>
      {backToLogin}
    </AuthShell>
  );
}
