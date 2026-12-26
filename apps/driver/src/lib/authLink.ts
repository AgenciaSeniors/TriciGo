// ============================================================
// TriciGo Driver — sign-in links (Google, Apple, email link)
//
// Every `tricigo-driver://auth/callback#access_token=…` link goes through here: the
// OS link listener (useAuthDeepLink) and the result of the in-app browser
// (login.tsx). A link never replaces another account's session; it is taken
// without asking only right after the user started a login on this phone, and
// otherwise the user is asked first. Rule: packages/utils/src/authCallback.ts.
//
// What went wrong is said here too, once: on Android the same link can come from
// the browser and from the listener, or from the listener alone.
// Mirror of apps/client/src/lib/authLink.ts (scheme tricigo).
// ============================================================

import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { completeAuthCallback, type AuthCallbackOutcome } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { logger } from '@tricigo/utils';
import {
  PENDING_LOGIN_STORAGE_KEY,
  decideAuthCallbackError,
  parseAuthCallbackError,
  parseAuthCallbackUrl,
  parsePendingLogin,
  serializePendingLogin,
  type AuthCallbackError,
  type AuthCallbackErrorDecision,
  type AuthCallbackTokens,
  type PendingLoginKind,
} from '@tricigo/utils/authCallback';
import { useAuthStore } from '@/stores/auth.store';

const SCHEMES = ['tricigo-driver'] as const;

/** Where Google and Apple send the person back. */
export const AUTH_REDIRECT_URL = 'tricigo-driver://auth/callback';

export type AuthLinkOutcome = AuthCallbackOutcome | AuthCallbackErrorDecision;

/** The session of a tap on Google or Apple being opened, by its link or by the credential of the
 *  Apple sheet (it can take seconds on a slow network), and how it ended. */
export type AuthLinkWork =
  | { active: true; attempt: string }
  | { active: false; attempt: string; signedIn: boolean; /** What broke it, when nobody explained it yet. */ error?: unknown };
const workListeners = new Set<(work: AuthLinkWork) => void>();
/** Those sessions, by attempt. Out of the login on purpose: it can close and open again meanwhile, and
 *  with its buttons on, a second account could sign in and the first one would then take its place. */
const opening = new Map<string, Promise<AuthCallbackOutcome>>();
/** The last tap since the app opened; null when the last login was an email link. */
let startedAttempt: string | null = null;
/** The link whose failure was already said. */
let explainedUrl: string | null = null;

export function onAuthLinkWork(listener: (work: AuthLinkWork) => void): () => void {
  workListeners.add(listener);
  return () => { workListeners.delete(listener); };
}

// Each call names its key: the key test (TG-92) cannot follow a key handed to t through a helper.

/** Call right before sending the user to Google/Apple: their link is then
 *  taken without asking for the next few minutes. With an `attempt`, only the
 *  link that brings it back (withLoginAttempt). */
export async function markLoginStarted(
  kind: PendingLoginKind,
  { expectedEmail, attempt = null }: { expectedEmail?: string; attempt?: string | null } = {},
): Promise<void> {
  startedAttempt = attempt;
  try {
    await AsyncStorage.setItem(PENDING_LOGIN_STORAGE_KEY, serializePendingLogin(kind, Date.now(), expectedEmail, attempt));
  } catch {
    // Without the marker the link still works, after a confirmation.
  }
}

function confirmLinkSignIn(accountLabel: string | null): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      i18n.t('auth.link_signin_title', { ns: 'common', defaultValue: '¿Entrar con esta cuenta?' }),
      accountLabel
        ? i18n.t('auth.link_signin_body', {
            ns: 'common',
            defaultValue: 'Este enlace abre la cuenta {{account}}. Si no pediste entrar desde aquí, toca Cancelar.',
            account: accountLabel,
          })
        : i18n.t('auth.link_signin_body_unknown', {
            ns: 'common',
            defaultValue: 'Este enlace abre una cuenta de TriciGo. Si no pediste entrar desde aquí, toca Cancelar.',
          }),
      [
        { text: i18n.t('cancel', { ns: 'common', defaultValue: 'Cancelar' }), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n.t('auth.link_signin_confirm', { ns: 'common', defaultValue: 'Entrar' }), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

/**
 * Finish a sign-in link. Returns null when `url` is not one (other deep
 * links), otherwise what happened.
 */
export async function handleAuthLink(url: string): Promise<AuthLinkOutcome | null> {
  const error = parseAuthCallbackError(url, SCHEMES);
  if (error) return finishFailedLink(url, error);
  const tokens = parseAuthCallbackUrl(url, SCHEMES);
  if (!tokens) return null;

  const attempt = tokens.attempt ?? null;
  // An email link is no button's work.
  if (attempt === null) return finishAuthLink(url, tokens);
  return openSession(attempt, () => finishAuthLink(url, tokens));
}

export function isOpeningSession(attempt: string): boolean {
  return opening.has(attempt);
}

/** Open the session of a tap, telling the login about it. The system and the in-app browser can both
 *  bring the same link: the second call waits for the first. */
export function openSession(attempt: string, open: () => Promise<AuthCallbackOutcome>): Promise<AuthCallbackOutcome> {
  let work = opening.get(attempt);
  if (!work) {
    work = openAndTell(attempt, open);
    opening.set(attempt, work);
  }
  return work;
}

async function openAndTell(attempt: string, open: () => Promise<AuthCallbackOutcome>): Promise<AuthCallbackOutcome> {
  workListeners.forEach((listener) => listener({ active: true, attempt }));
  let signedIn = false;
  let error: unknown;
  try {
    const outcome = await open();
    signedIn = outcome === 'signed_in' || outcome === 'already_signed_in';
    return outcome;
  } catch (err) {
    error = err;
    throw err;
  } finally {
    opening.delete(attempt);
    workListeners.forEach((listener) => listener({ active: false, attempt, signedIn, error }));
  }
}

/** Say why a link did not sign in, once per link. */
function explain(url: string, body: string): void {
  if (explainedUrl === url) return;
  explainedUrl = url;
  Toast.show({
    type: 'error',
    text1: i18n.t('auth.social_login_failed_title', { ns: 'common', defaultValue: 'No se pudo iniciar sesión' }),
    text2: body,
  });
}

/** The way out of a failed link: another try, or another email. */
function failedBody(attempt: string | null | undefined): string {
  return attempt
    ? i18n.t('auth.social_login_failed_body', { ns: 'common', defaultValue: 'Prueba de nuevo o usa tu número de teléfono.' })
    : i18n.t('auth.link_signin_failed_body', { ns: 'common', defaultValue: 'El enlace venció o ya se usó. Pide uno nuevo.' });
}

async function finishFailedLink(url: string, link: AuthCallbackError): Promise<AuthCallbackErrorDecision> {
  const stored = await AsyncStorage.getItem(PENDING_LOGIN_STORAGE_KEY).catch(() => null);
  const outcome = decideAuthCallbackError({ link, pending: parsePendingLogin(stored), startedAttempt, now: Date.now() });
  if (outcome === 'login_failed') {
    explain(url, link.code === 'user_banned'
      ? i18n.t('auth.account_blocked', {
          ns: 'common',
          defaultValue: 'Tu cuenta está bloqueada. Escribe a soporte@tricigo.com si crees que es un error.',
        })
      : failedBody(link.attempt));
    logger.warn('[AuthLink] sign-in came back with an error', { error: link.error, code: link.code });
  }
  return outcome;
}

async function finishAuthLink(url: string, tokens: AuthCallbackTokens): Promise<AuthCallbackOutcome> {
  // A newer tap counts before its marker is stored, and when it could not be.
  if (tokens.attempt && startedAttempt && tokens.attempt !== startedAttempt) return 'superseded';
  const outcome = await completeAuthCallback(tokens, {
    readPending: () => AsyncStorage.getItem(PENDING_LOGIN_STORAGE_KEY),
    clearPending: () => AsyncStorage.removeItem(PENDING_LOGIN_STORAGE_KEY),
    confirm: confirmLinkSignIn,
    currentUserId: () => useAuthStore.getState().user?.id ?? null,
  });

  if (outcome === 'other_account_signed_in') {
    Toast.show({
      type: 'info',
      text1: i18n.t('auth.link_signin_other_session_title', { ns: 'common', defaultValue: 'Ya tienes una sesión abierta' }),
      text2: i18n.t('auth.link_signin_other_session_body', {
        ns: 'common',
        defaultValue: 'Ese enlace es de otra cuenta. Para usarlo, primero cierra sesión.',
      }),
    });
  } else if (outcome === 'failed' || (outcome === 'invalid_token' && tokens.attempt && tokens.attempt === startedAttempt)) {
    explain(url, failedBody(tokens.attempt));
  }
  if (outcome !== 'signed_in' && outcome !== 'already_signed_in') {
    logger.warn('[AuthLink] sign-in link not used', { outcome });
  }
  return outcome;
}
