// ============================================================
// TriciGo Driver — sign-in links (Google, Apple, email link)
//
// Every `tricigo-driver://auth/callback#access_token=…` link goes through here: the
// OS link listener (useAuthDeepLink) and the result of the in-app browser
// (login.tsx). A link never replaces another account's session; it is taken
// without asking only right after the user started a login on this phone, and
// otherwise the user is asked first. Rule: packages/utils/src/authCallback.ts.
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
  parseAuthCallbackUrl,
  serializePendingLogin,
  type AuthCallbackTokens,
  type PendingLoginKind,
} from '@tricigo/utils/authCallback';
import { useAuthStore } from '@/stores/auth.store';

const SCHEMES = ['tricigo-driver'] as const;

/** Where Google and Apple send the person back. */
export const AUTH_REDIRECT_URL = 'tricigo-driver://auth/callback';

/** A sign-in link being finished (setting the session can take seconds on a slow
 *  network), and how it ended. Two calls for one link count as one piece of work. */
export type AuthLinkWork =
  /** `startedWith`: the login this phone started last, null when it started none. */
  | { active: true; startedWith: PendingLoginKind | null }
  | { active: false; signedIn: boolean };
const workListeners = new Set<(work: AuthLinkWork) => void>();
let openLinks = 0;
let anySignedIn = false;
let startedWith: PendingLoginKind | null = null;

export function onAuthLinkWork(listener: (work: AuthLinkWork) => void): () => void {
  workListeners.add(listener);
  return () => { workListeners.delete(listener); };
}

// Each call names its key: the key test (TG-92) cannot follow a key handed to t through a helper.

/** Call right before sending the user to Google/Apple: their link is then
 *  taken without asking for the next few minutes. */
export async function markLoginStarted(kind: PendingLoginKind, expectedEmail?: string | null): Promise<void> {
  startedWith = kind;
  try {
    await AsyncStorage.setItem(PENDING_LOGIN_STORAGE_KEY, serializePendingLogin(kind, Date.now(), expectedEmail));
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
export async function handleAuthLink(url: string): Promise<AuthCallbackOutcome | null> {
  const tokens = parseAuthCallbackUrl(url, SCHEMES);
  if (!tokens) return null;

  if (openLinks++ === 0) {
    anySignedIn = false;
    workListeners.forEach((listener) => listener({ active: true, startedWith }));
  }
  try {
    const outcome = await finishAuthLink(tokens);
    if (outcome === 'signed_in' || outcome === 'already_signed_in') anySignedIn = true;
    return outcome;
  } finally {
    if (--openLinks === 0) {
      const signedIn = anySignedIn;
      workListeners.forEach((listener) => listener({ active: false, signedIn }));
    }
  }
}

async function finishAuthLink(tokens: AuthCallbackTokens): Promise<AuthCallbackOutcome> {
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
  } else if (outcome === 'failed') {
    Toast.show({
      type: 'error',
      text1: i18n.t('auth.social_login_failed_title', { ns: 'common', defaultValue: 'No se pudo iniciar sesión' }),
      text2: i18n.t('auth.link_signin_failed_body', { ns: 'common', defaultValue: 'El enlace venció o ya se usó. Pide uno nuevo.' }),
    });
  }
  if (outcome !== 'signed_in' && outcome !== 'already_signed_in') {
    logger.warn('[AuthLink] sign-in link not used', { outcome });
  }
  return outcome;
}
