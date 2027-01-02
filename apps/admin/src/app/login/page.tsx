'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n';
import { createBrowserClient } from '@/lib/supabase-server';
import { safeInternalPath } from '@tricigo/utils/htmlSafety';
import { GoogleIcon } from '@/components/ui/GoogleIcon';
import {
  AuthAlert,
  AuthDivider,
  AuthShell,
  BUTTON_GOOGLE,
  BUTTON_SECONDARY,
  INPUT,
  LABEL,
  PasswordField,
  Spinner,
  TEXT_LINK,
  inputBorder,
} from '@/components/auth/AuthShell';
import { authErrorKey, loginParamErrorKey, type AuthErrorKey } from '@/components/auth/authErrors';

type Busy = 'google' | 'password' | null;

interface ShownError {
  key: AuthErrorKey;
  /** Google errors show above the Google button; password ones next to the form. */
  from: 'google' | 'password';
}

/** The answers that are about what was typed: both fields are marked as invalid. */
const FIELD_ERRORS = new Set<AuthErrorKey>([
  'auth_errors.wrong_password',
  'auth_errors.invalid_email',
  'auth_errors.email_not_confirmed',
]);

const ERROR_ID = 'login-error';

export default function AdminLoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useTranslation('admin');
  const rawRedirect = searchParams.get('redirect') ?? '/';
  // BUG-018: only paths on this site. safeInternalPath also refuses "/\host", which
  // browsers read as "//host" (another site).
  const redirect = safeInternalPath(rawRedirect) ?? '/';
  const errorParam = searchParams.get('error');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  /** A second click before React re-renders still finds the first one running. */
  const busyRef = useRef<Busy>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const start = (what: Exclude<Busy, null>): boolean => {
    if (busyRef.current) return false;
    busyRef.current = what;
    setBusy(what);
    setError(null);
    return true;
  };

  const stop = () => {
    busyRef.current = null;
    setBusy(null);
  };

  // The middleware or /auth/callback sent the person back here with a reason (a blocked
  // account, a Google sign-in that did not finish): whatever was running is over.
  useEffect(() => {
    busyRef.current = null;
    setBusy(null);
    setError(null);
  }, [errorParam]);

  // Back from Google (or from the panel) the browser may restore this page from its
  // cache with the buttons still waiting: they work again.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        busyRef.current = null;
        setBusy(null);
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  const handleGoogleSignIn = async () => {
    if (!start('google')) return;
    try {
      const supabase = createBrowserClient();
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        // Return to the /auth/callback route handler, which exchanges the PKCE
        // code for a session (sets auth cookies) before the middleware runs.
        // `redirect` preserves the page the user was originally headed to.
        options: {
          redirectTo: `${window.location.origin}/auth/callback?redirect=${encodeURIComponent(redirect)}`,
        },
      });
      if (oauthError) {
        setError({ key: authErrorKey(oauthError, 'google'), from: 'google' });
        stop();
      }
      // On success the browser is on its way to Google: the button keeps waiting.
    } catch (err) {
      setError({ key: authErrorKey(err, 'google'), from: 'google' });
      stop();
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!start('password')) return;

    try {
      const supabase = createBrowserClient();
      const { error: authError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (authError) {
        const key = authErrorKey(authError, 'password');
        setError({ key, from: 'password' });
        stop();
        if (key === 'auth_errors.wrong_password') passwordRef.current?.select();
        return;
      }

      // Signed in: the panel opens. The button keeps waiting until it does.
      router.push(redirect);
      router.refresh();
    } catch (err) {
      setError({ key: authErrorKey(err, 'password'), from: 'password' });
      stop();
    }
  };

  const paramError = loginParamErrorKey(errorParam);
  const topError = error?.from === 'google' ? error.key : !error ? paramError : null;
  const formError = error?.from === 'password' ? error.key : null;
  const fieldsInvalid = formError !== null && FIELD_ERRORS.has(formError);

  return (
    <AuthShell title={t('login.title')} description={t('login.subtitle')}>
      {topError && <AuthAlert>{t(topError)}</AuthAlert>}

      <button
        type="button"
        onClick={() => void handleGoogleSignIn()}
        disabled={busy !== null}
        aria-busy={busy === 'google' || undefined}
        className={BUTTON_GOOGLE}
      >
        {busy === 'google' ? <Spinner /> : <GoogleIcon className="h-5 w-5 shrink-0" />}
        {busy === 'google' ? t('login.google_redirecting') : t('login.sign_in_with_google')}
      </button>

      <AuthDivider label={t('login.email_divider')} />

      <form onSubmit={(e) => void handleLogin(e)} className="space-y-4" aria-describedby={formError ? ERROR_ID : undefined}>
        <div>
          <label htmlFor="email" className={LABEL}>
            {t('login.email_label')}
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
            aria-invalid={fieldsInvalid || undefined}
            aria-describedby={fieldsInvalid ? ERROR_ID : undefined}
            className={`${INPUT} ${inputBorder(fieldsInvalid)} mt-1.5`}
            placeholder={t('login.email_placeholder')}
          />
        </div>

        <PasswordField
          id="password"
          name="password"
          label={t('login.password_label')}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          invalid={fieldsInvalid}
          inputRef={passwordRef}
          aria-describedby={fieldsInvalid ? ERROR_ID : undefined}
          below={
            <div className="mt-1 flex justify-end">
              <Link href="/forgot-password" className={`${TEXT_LINK} inline-flex min-h-11 items-center text-sm`}>
                {t('login.forgot_password')}
              </Link>
            </div>
          }
        />

        {formError && <AuthAlert id={ERROR_ID}>{t(formError)}</AuthAlert>}

        <button
          type="submit"
          disabled={busy !== null}
          aria-busy={busy === 'password' || undefined}
          className={BUTTON_SECONDARY}
        >
          {busy === 'password' && <Spinner />}
          {busy === 'password' ? t('login.logging_in') : t('login.login_button')}
        </button>
      </form>
    </AuthShell>
  );
}
