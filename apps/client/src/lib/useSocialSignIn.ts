// ============================================================
// TriciGo — the Google and Apple buttons of the login (TG-7)
//
// Coming back from the browser without choosing an account left both buttons
// off, showing "...", for 30 s. Each tap is now an attempt that owns the
// buttons: what arrives late from an earlier attempt changes nothing.
//
// On Android, expo-web-browser 55 calls the browser closed ('dismiss') as soon
// as the app is active again. That can happen before the sign-in link arrives,
// or with the browser still alive in recents. So a dismissal frees the buttons
// and nothing else: the pending-login marker stays, and the link listener
// finishes the login when the link comes. While it does, the button that was
// tapped says it is working again (onAuthLinkWork), whatever its browser says.
//
// The return address carries the attempt, and the link brings it back: the one
// of a tap that another replaced opens no session (utils/authCallback.ts), and
// neither does what was still pending of it: its page, its Apple credential.
//
// The two apps have this same file; useSocialSignInMirror.test.ts compares them.
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as AppleAuthentication from 'expo-apple-authentication';
import { authService } from '@tricigo/api';
import { newLoginAttempt, withLoginAttempt } from '@tricigo/utils/authCallback';
import { AUTH_REDIRECT_URL, handleAuthLink, isOpeningSession, markLoginStarted, onAuthLinkWork, openSession } from '@/lib/authLink';

export type SocialProvider = 'google' | 'apple';

/**
 * The buttons never stay off for good: if nothing says how an attempt ended, it
 * ends here. The time out of the app does not count: a password and a second
 * factor can take longer than this. (On iPhone the browser is a sheet over the
 * app, which hides the buttons until it closes.)
 */
export const SOCIAL_ATTEMPT_MAX_MS = 30_000;
/**
 * And while its session is being opened. Longer than its requests can take (30 s
 * each, api/timeoutFetch.ts): with the buttons back before it ends, a second
 * account could sign in and this one would then take its place.
 */
export const SOCIAL_OPENING_MAX_MS = 120_000;

interface Attempt {
  provider: SocialProvider;
  /** Its name, which its link brings back. */
  key: string;
}
/** The last tap of the app. The login can close and open again before its session is open. */
let lastTap: Attempt | null = null;

/** What an attempt asks before each step that others would notice. */
interface Turn {
  /** It has the buttons. */
  isMine: () => boolean;
  /** Back from the browser or the sheet: the buttons are its own again. False when it was left behind. */
  isBack: () => boolean;
}

/** Google, and Apple where there is no native sheet. True when a session was opened. */
async function signInWithBrowser({ provider, key }: Attempt, turn: Turn): Promise<boolean> {
  const web = Platform.OS === 'web';
  const redirectTo = web ? window.location.origin : withLoginAttempt(AUTH_REDIRECT_URL, key);
  await markLoginStarted('oauth', { attempt: web ? null : key });
  const data = provider === 'google'
    ? await authService.signInWithGoogle(redirectTo)
    : await authService.signInWithApple(redirectTo);
  // On the web the page itself goes to the provider.
  if (Platform.OS === 'web') return true;
  if (!data?.url) throw new Error('No sign-in URL');
  if (!turn.isMine()) return false;

  // BUG-201/202: an auth session (ASWebAuthenticationSession / Custom Tabs)
  // closes on the redirect and does not show the raw Supabase URL.
  // With the attempt in the address, the late link of another one is not taken for its own.
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success' || !turn.isBack()) return false;
  // BUG-201: the redirect can come back here without the OS firing the link event.
  const outcome = await handleAuthLink(result.url);
  if (outcome === null) throw new Error('The sign-in came back without a session');
  // Any other outcome was already explained by handleAuthLink, when there was something to say.
  return outcome === 'signed_in' || outcome === 'already_signed_in';
}

/** iOS: the native Sign in with Apple sheet, whose identity token is exchanged for a session. */
async function signInWithAppleSheet({ key }: Attempt, turn: Turn): Promise<boolean> {
  // No link comes back from the sheet, and one of an earlier tap no longer opens a session.
  await markLoginStarted('oauth', { attempt: key });
  if (!turn.isMine()) return false;
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
    });
  } catch (err) {
    if ((err as { code?: string } | null)?.code === 'ERR_REQUEST_CANCELED') return false;
    throw err;
  }
  if (!turn.isBack()) return false;
  const { identityToken } = credential;
  if (!identityToken) throw new Error('No Apple identity token');
  // Apple hands the name back ONLY on the first authorization and never inside
  // the identity token, so it is forwarded here or lost for good, and the app
  // would then ask for a name Apple already gave (App Store Guideline 4).
  const fullName = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ').trim();
  await openSession(key, async () => {
    await authService.signInWithAppleIdToken(identityToken, { fullName });
    return 'signed_in';
  });
  return true;
}

export interface SocialSignIn {
  /** The button that is working; the others are off while it does. */
  working: SocialProvider | null;
  start: (provider: SocialProvider) => Promise<void>;
}

export function useSocialSignIn(options: {
  /** iOS with Sign in with Apple available. */
  appleNative: boolean;
  /** The sign-in failed (never called when the person cancelled). */
  onFailed: (err: unknown) => void;
}): SocialSignIn {
  const [working, setWorking] = useState<SocialProvider | null>(null);
  const owner = useRef<string | null>(null);
  const last = useRef<Attempt | null>(null);
  /** The attempt this login started: `start` says how it failed. One of a login that closed has nobody there. */
  const started = useRef<string | null>(null);
  /** The attempt whose session is being opened, or is open: its browser no longer says how it ended. */
  const linkWork = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxMs = useRef(SOCIAL_ATTEMPT_MAX_MS);
  const latest = useRef(options);
  latest.current = options;

  const end = useCallback((key: string) => {
    if (owner.current !== key) return;
    owner.current = null;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setWorking(null);
  }, []);

  /** The limit counts from now, or from when the app is in front again. */
  const limit = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const key = owner.current;
    const away = AppState.currentState === 'background' || AppState.currentState === 'inactive';
    timer.current = key === null || away ? null : setTimeout(() => end(key), maxMs.current);
  }, [end]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', limit);
    return () => subscription.remove();
  }, [limit]);

  /** The attempt has the buttons, for up to `ms`. False when it was left behind. */
  const hold = useCallback((attempt: Attempt, ms: number): boolean => {
    // A later attempt, or the login gone, already took them from it.
    if (last.current !== attempt) return false;
    owner.current = attempt.key;
    maxMs.current = ms;
    limit();
    setWorking(attempt.provider);
    return true;
  }, [limit]);

  useEffect(() => {
    const stop = onAuthLinkWork((work) => {
      const attempt = last.current;
      // The link of an attempt that another replaced, or that this login did not start.
      if (!attempt || work.attempt !== attempt.key) return;
      if (work.active) {
        linkWork.current = attempt.key;
        // Its time in the browser is over, also when the browser "closed" first.
        hold(attempt, SOCIAL_OPENING_MAX_MS);
      } else if (work.signedIn) {
        // The buttons stay off until the app leaves the login.
        hold(attempt, SOCIAL_ATTEMPT_MAX_MS);
      } else {
        linkWork.current = null;
        end(attempt.key);
        if (work.error !== undefined && started.current !== attempt.key) latest.current.onFailed(work.error);
      }
    });
    last.current = lastTap;
    if (lastTap && isOpeningSession(lastTap.key)) {
      linkWork.current = lastTap.key;
      hold(lastTap, SOCIAL_OPENING_MAX_MS);
    }
    return () => {
      stop();
      // Whatever is still running no longer has a login to speak in.
      last.current = null;
      owner.current = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [end, hold]);

  const start = useCallback(async (provider: SocialProvider) => {
    if (owner.current !== null) return;
    const attempt: Attempt = { provider, key: newLoginAttempt() };
    last.current = lastTap = attempt;
    started.current = attempt.key;
    hold(attempt, SOCIAL_ATTEMPT_MAX_MS);
    const turn: Turn = {
      isMine: () => owner.current === attempt.key,
      isBack: () => hold(attempt, SOCIAL_OPENING_MAX_MS),
    };
    try {
      const signedIn = provider === 'apple' && latest.current.appleNative
        ? await signInWithAppleSheet(attempt, turn)
        : await signInWithBrowser(attempt, turn);
      // Signed in: the buttons stay off until the app leaves the login.
      if (!signedIn && linkWork.current !== attempt.key) end(attempt.key);
    } catch (err) {
      if (linkWork.current === attempt.key) return;
      end(attempt.key);
      // Said however long it took, unless the person already tried again.
      if (last.current === attempt) latest.current.onFailed(err);
    }
  }, [end, hold]);

  return { working, start };
}
