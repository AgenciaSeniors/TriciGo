'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { MailX } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { teamService, type PublicInvitation } from '@tricigo/api';
import { isInvitationToken } from '@tricigo/utils/teamInvitation';
import { createBrowserClient } from '@/lib/supabase-server';
import { signedInPanelHome } from '@/lib/panelAccountHome';
import { formatAdminDate } from '@/lib/formatDate';
import { GoogleIcon } from '@/components/ui/GoogleIcon';
import {
  AuthAlert,
  AuthDivider,
  AuthShell,
  BUTTON_GOOGLE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  Spinner,
} from '@/components/auth/AuthShell';
import { authErrorKey } from '@/components/auth/authErrors';
import { InvitationCodeForm } from './InvitationCodeForm';

/**
 * The page an invitation e-mail links to (00661). Public: it reads the invitation
 * with its token (role, who invited, the address masked) and signs in with Google,
 * or accepts with a code sent to the invited address (00664).
 * /auth/callback accepts the invitation with the same token.
 */
export default function InvitationPage() {
  const { t } = useTranslation('admin');
  const params = useParams<{ token: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';
  const [invitation, setInvitation] = useState<PublicInvitation | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  /** The code form accepted the invitation, or found it over: Google is no use any more. */
  const [googleOff, setGoogleOff] = useState(false);
  /** Where "Ir al panel" goes, when the signed-in account has a panel role. */
  const [panelHomePath, setPanelHomePath] = useState<string | null>(null);

  useEffect(() => {
    if (!isInvitationToken(token)) {
      setInvitation({ status: 'not_found' });
      return;
    }
    let cancelled = false;
    teamService
      .getInvitation(token)
      .then((inv) => {
        if (!cancelled) setInvitation(inv);
      })
      .catch(() => {
        if (!cancelled) setError(t('invitation.load_error', { defaultValue: 'No pudimos cargar la invitación. Intenta de nuevo.' }));
      });
    return () => {
      cancelled = true;
    };
  }, [token, t]);

  const signIn = async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setError('');
    const { error: oauthError } = await createBrowserClient().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback?invite=${token}`,
        // Lets the person pick the Google account of the invited address.
        queryParams: { prompt: 'select_account' },
      },
    });
    if (oauthError) {
      setError(t(authErrorKey(oauthError, 'google')));
      startingRef.current = false;
      setStarting(false);
    }
  };

  const roleLabel = (role?: string) => t(`team.role_${role ?? 'admin'}`, { defaultValue: role ?? '' });

  const pending = invitation?.status === 'pending';
  const over = invitation !== null && !pending;

  // An invitation that no longer works still leaves a way in (TG-121): sign in, or go
  // to the panel if this browser already has an account of the panel.
  useEffect(() => {
    if (!over) return;
    let cancelled = false;
    void signedInPanelHome(createBrowserClient()).then((home) => {
      if (!cancelled) setPanelHomePath(home);
    });
    return () => {
      cancelled = true;
    };
  }, [over]);

  return (
    <AuthShell
      title={pending ? t('invitation.title', { defaultValue: 'Te invitaron al panel de TriciGo' }) : undefined}
      icon={invitation && !pending ? <MailX className="h-6 w-6" aria-hidden="true" /> : undefined}
    >
      {!invitation && !error && (
        <p role="status" className="flex items-center gap-2.5 text-[15px] text-ink-muted">
          <Spinner />
          {t('invitation.loading', { defaultValue: 'Cargando la invitación…' })}
        </p>
      )}

      {invitation?.status === 'pending' && (
        <>
          <div className="space-y-2 text-[15px] leading-relaxed text-ink-muted">
            <p>
              {t('invitation.body', {
                defaultValue: '{{inviter}} te invitó con el rol {{role}}.',
                inviter: invitation.inviter_name || t('invitation.someone', { defaultValue: 'Alguien del equipo' }),
                role: roleLabel(invitation.role),
              })}
            </p>
            <p>
              {t('invitation.use_google', {
                defaultValue:
                  'Entra con la cuenta de Google de {{email}}, o crea tu cuenta con un código que te mandamos a esa dirección.',
                email: invitation.email_masked ?? '',
              })}
            </p>
            {invitation.expires_at && (
              <p className="text-sm">
                {t('invitation.expires', { defaultValue: 'Vence el {{date}}.', date: formatAdminDate(invitation.expires_at) })}
              </p>
            )}
          </div>
          {!googleOff && (
            <>
              <button
                type="button"
                onClick={() => void signIn()}
                disabled={starting}
                aria-busy={starting || undefined}
                className={BUTTON_GOOGLE}
              >
                {starting ? <Spinner /> : <GoogleIcon className="h-5 w-5 shrink-0" />}
                {t('invitation.sign_in', { defaultValue: 'Entrar con Google' })}
              </button>
              <AuthDivider label={t('login.or_divider')} />
            </>
          )}
          <InvitationCodeForm
            token={token}
            emailMasked={invitation.email_masked ?? ''}
            onSettled={() => setGoogleOff(true)}
          />
        </>
      )}

      {invitation && invitation.status !== 'pending' && (
        <p role="alert" className="text-[15px] leading-relaxed text-ink">
          {invitation.status === 'expired'
            ? t('invitation.expired', { defaultValue: 'La invitación venció. Pídele a quien te invitó que te mande una nueva.' })
            : invitation.status === 'canceled'
              ? t('invitation.canceled', { defaultValue: 'La invitación fue cancelada. Si crees que es un error, pídele a quien te invitó una nueva.' })
              : invitation.status === 'accepted'
                ? t('invitation.accepted', { defaultValue: 'Esta invitación ya se usó. Entra desde la página de inicio de sesión.' })
                : t('invitation.not_found', { defaultValue: 'No encontramos esa invitación. Revisa el enlace o pide uno nuevo.' })}
        </p>
      )}

      {over && (
        <div className="space-y-3">
          {panelHomePath && (
            <Link href={panelHomePath} className={BUTTON_PRIMARY}>
              {t('invitation.go_panel', { defaultValue: 'Ir al panel' })}
            </Link>
          )}
          <Link href="/login" className={panelHomePath ? BUTTON_QUIET : BUTTON_PRIMARY}>
            {t('invitation.go_login', { defaultValue: 'Iniciar sesión' })}
          </Link>
        </div>
      )}

      {error && <AuthAlert>{error}</AuthAlert>}
    </AuthShell>
  );
}
