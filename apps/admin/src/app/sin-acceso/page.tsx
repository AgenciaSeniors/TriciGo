'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LogOut, ShieldAlert } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { maskedEmailParam, noAccessReason } from '@tricigo/utils/teamInvitation';
import { createBrowserClient } from '@/lib/supabase-server';
import { signedInPanelHome } from '@/lib/panelAccountHome';
import { GoogleIcon } from '@/components/ui/GoogleIcon';
import {
  AuthAlert,
  AuthShell,
  BUTTON_GOOGLE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  Spinner,
} from '@/components/auth/AuthShell';
import { authErrorKey, type AuthErrorKey } from '@/components/auth/authErrors';

/**
 * Where the panel sends a signed-in account that has no panel role (00661), with
 * the reason: no invitation, the invitation is for another address, it expired, etc.
 * Public on purpose (outside the middleware), so it never loops. Because it is public,
 * it checks the account itself: one with a panel role goes to its home (TG-121).
 */
function NoAccess() {
  const { t } = useTranslation('admin');
  const router = useRouter();
  const params = useSearchParams();
  const reason = noAccessReason(params.get('reason'));
  // Only the masked shape the server produces; a hand-made link shows no address.
  const invited = maskedEmailParam(params.get('email'));
  const [signedInAs, setSignedInAs] = useState('');
  /** Which button is running; both stay off until it finishes. */
  const [leaving, setLeaving] = useState<'google' | 'sign_out' | null>(null);
  const leavingRef = useRef(false);
  const [error, setError] = useState<AuthErrorKey | null>(null);
  /** Until the role is read, nothing says "no access": the account may have it. */
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const supabase = createBrowserClient();
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      setSignedInAs(data.session?.user.email ?? '');
      const home = await signedInPanelHome(supabase);
      if (cancelled) return;
      if (home) {
        router.replace(home);
        return;
      }
      setChecked(true);
    })().catch(() => {
      if (!cancelled) setChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  const signOut = async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving('sign_out');
    await createBrowserClient().auth.signOut();
    router.replace('/login');
  };

  // Google signs the same account in again unless it is asked to show the account picker.
  // Back in the panel, the middleware accepts a pending invitation for the new address.
  const otherGoogleAccount = async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving('google');
    setError(null);
    const supabase = createBrowserClient();
    await supabase.auth.signOut();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (oauthError) {
      setError(authErrorKey(oauthError, 'google'));
      leavingRef.current = false;
      setLeaving(null);
    }
  };
  const offerOtherAccount = reason === 'none' || reason === 'wrong_account' || reason === 'needs_google';

  // The account's address is shown when the session has one (Google, Apple).
  const messages: Record<string, string> = {
    none: signedInAs
      ? t('no_access.none', {
          defaultValue:
            'Entraste como {{account}}, y esa cuenta no tiene acceso al panel. Si trabajas en TriciGo, pídele a un superadministrador que te invite. Si ya te invitaron, abre el enlace de la invitación y entra con la cuenta de Google de esa dirección o con un código que te mandamos a ella.',
          account: signedInAs,
        })
      : t('no_access.none_unknown', {
          defaultValue:
            'Esta cuenta no tiene acceso al panel. Si trabajas en TriciGo, pídele a un superadministrador que te invite. Si ya te invitaron, abre el enlace de la invitación y entra con la cuenta de Google de esa dirección o con un código que te mandamos a ella.',
        }),
    wrong_account: !invited
      ? t('no_access.wrong_account_no_email', {
          defaultValue: 'La invitación es para otra dirección. Abre el enlace de la invitación y entra con la cuenta de Google de esa dirección o con un código que te mandamos a ella.',
        })
      : signedInAs
      ? t('no_access.wrong_account', {
          defaultValue: 'La invitación es para {{invited}}, pero entraste como {{account}}. Abre el enlace de la invitación y entra con la cuenta de Google de esa dirección o con un código que te mandamos a ella.',
          invited,
          account: signedInAs,
        })
      : t('no_access.wrong_account_unknown', {
          defaultValue: 'La invitación es para {{invited}}, pero entraste con otra cuenta. Abre el enlace de la invitación y entra con la cuenta de Google de esa dirección o con un código que te mandamos a ella.',
          invited,
        }),
    needs_google: invited
      ? t('no_access.needs_google', {
          defaultValue: 'La invitación es para {{invited}}. Para aceptarla, abre el enlace de la invitación y entra con la cuenta de Google de esa dirección o con un código que te mandamos a ella.',
          invited,
        })
      : t('no_access.needs_google_no_email', {
          defaultValue: 'Para aceptar la invitación, abre su enlace y entra con la cuenta de Google de la dirección a la que llegó o con un código que te mandamos a ella.',
        }),
    expired: t('no_access.expired', { defaultValue: 'La invitación venció. Pídele a quien te invitó que te mande una nueva.' }),
    canceled: t('no_access.canceled', { defaultValue: 'La invitación fue cancelada. Si crees que es un error, pídele a quien te invitó una nueva.' }),
    used: t('no_access.used', { defaultValue: 'Esa invitación ya se usó.' }),
    blocked: t('no_access.blocked', { defaultValue: 'Tu cuenta está bloqueada. Escribe a soporte@tricigo.com.' }),
    not_found: t('no_access.not_found', { defaultValue: 'No encontramos esa invitación. Revisa el enlace o pide uno nuevo.' }),
  };

  if (!checked) {
    return (
      <AuthShell>
        <p role="status" className="flex items-center gap-2.5 text-[15px] text-ink-muted">
          <Spinner />
          {t('no_access.checking', { defaultValue: 'Revisando tu cuenta…' })}
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      icon={<ShieldAlert className="h-6 w-6" aria-hidden="true" />}
      title={t('no_access.title', { defaultValue: 'Sin acceso al panel' })}
    >
      <p role="alert" className="text-[15px] leading-relaxed text-ink-muted">
        {messages[reason]}
      </p>
      {error && <AuthAlert>{t(error)}</AuthAlert>}
      <div className="space-y-3">
        {offerOtherAccount && (
          <button
            type="button"
            onClick={() => void otherGoogleAccount()}
            disabled={leaving !== null}
            aria-busy={leaving === 'google' || undefined}
            className={BUTTON_GOOGLE}
          >
            {leaving === 'google' ? <Spinner /> : <GoogleIcon className="h-5 w-5 shrink-0" />}
            {t('no_access.other_google', { defaultValue: 'Entrar con otra cuenta de Google' })}
          </button>
        )}
        <button
          type="button"
          onClick={() => void signOut()}
          disabled={leaving !== null}
          aria-busy={leaving === 'sign_out' || undefined}
          className={offerOtherAccount ? `${BUTTON_QUIET} gap-2` : BUTTON_PRIMARY}
        >
          {leaving === 'sign_out' ? <Spinner /> : <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {t('no_access.sign_out', { defaultValue: 'Cerrar sesión' })}
        </button>
      </div>
    </AuthShell>
  );
}

export default function NoAccessPage() {
  return (
    <Suspense fallback={null}>
      <NoAccess />
    </Suspense>
  );
}
