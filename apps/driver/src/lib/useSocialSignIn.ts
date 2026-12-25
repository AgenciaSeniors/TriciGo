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
// tapped says it is working again (onAuthLinkWork).
//
// The two apps have this same file; useSocialSignInMirror.test.ts compares them.
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as AppleAuthentication from 'expo-apple-authentication';
import { authService } from '@tricigo/api';
import { AUTH_REDIRECT_URL, handleAuthLink, markLoginStarted, onAuthLinkWork } from '@/lib/authLink';

export type SocialProvider = 'google' | 'apple';

/**
 * The buttons never stay off for good: if nothing says how an attempt ended, it
 * ends here. The time in the browser or the sheet does not count against what
 * comes after it: a password and a second factor can take longer than this.
 */
export const SOCIAL_ATTEMPT_MAX_MS = 30_000;

/** The person closed the browser or the Apple sheet, or refused on the provider's page. */
function refusedByPerson(url: string): boolean {
  // GoTrue passes on the provider's error as it came: access_denied from Google,
  // user_cancelled_authorize from Apple's page. Its own refusals (a blocked
  // account, sign-ups off) carry an error_code, and those are not a choice.
  return /[?#&]error=(access_denied|user_cancelled_authorize)(&|$)/.test(url) && !/[?#&]error_code=/.test(url);
}

/** Google, and Apple where there is no native sheet. True when a session was opened. */
async function signInWithBrowser(provider: SocialProvider, onReturn: () => void): Promise<boolean> {
  const redirectTo = Platform.OS === 'web' ? window.location.origin : AUTH_REDIRECT_URL;
  await markLoginStarted('oauth');
  const data = provider === 'google'
    ? await authService.signInWithGoogle(redirectTo)
    : await authService.signInWithApple(redirectTo);
  // On the web the page itself goes to the provider.
  if (Platform.OS === 'web') return true;
  if (!data?.url) throw new Error('No sign-in URL');

  // BUG-201/202: an auth session (ASWebAuthenticationSession / Custom Tabs)
  // closes on the redirect and does not show the raw Supabase URL.
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return false;
  onReturn();
  // BUG-201: the redirect can come back here without the OS firing the link event.
  const outcome = await handleAuthLink(result.url);
  if (outcome === null && !refusedByPerson(result.url)) throw new Error('The sign-in came back without a session');
  // Any other outcome was already explained by handleAuthLink.
  return outcome === 'signed_in' || outcome === 'already_signed_in';
}

/** iOS: the native Sign in with Apple sheet, whose identity token is exchanged for a session. */
async function signInWithAppleSheet(onReturn: () => void): Promise<boolean> {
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
  onReturn();
  if (!credential.identityToken) throw new Error('No Apple identity token');
  // Apple hands the name back ONLY on the first authorization and never inside
  // the identity token, so it is forwarded here or lost for good, and the app
  // would then ask for a name Apple already gave (App Store Guideline 4).
  const fullName = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean).join(' ').trim();
  await authService.signInWithAppleIdToken(credential.identityToken, { fullName });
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
  const [attempt, setAttempt] = useState<{ id: number; provider: SocialProvider } | null>(null);
  const owner = useRef<number | null>(null);
  const lastId = useRef(0);
  const lastProvider = useRef<SocialProvider | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(options);
  latest.current = options;

  const end = useCallback((id: number) => {
    if (owner.current !== id) return;
    owner.current = null;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setAttempt(null);
  }, []);

  /** The attempt has the buttons, for up to SOCIAL_ATTEMPT_MAX_MS from now. */
  const hold = useCallback((id: number, provider: SocialProvider) => {
    // A later attempt, or the login gone, already took them from it.
    if (lastId.current !== id) return;
    owner.current = id;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => end(id), SOCIAL_ATTEMPT_MAX_MS);
    setAttempt({ id, provider });
  }, [end]);

  const begin = useCallback((provider: SocialProvider): number => {
    const id = ++lastId.current;
    lastProvider.current = provider;
    hold(id, provider);
    return id;
  }, [hold]);

  useEffect(() => {
    // A link that arrives with no attempt open belongs to the last one: its browser "closed" first.
    let linkAttempt: number | null = null;
    const stop = onAuthLinkWork((work) => {
      if (work.active) {
        linkAttempt = null;
        const provider = lastProvider.current;
        // An email link, or a link this login did not start, is not a button's work.
        if (!provider || work.startedWith !== 'oauth') return;
        if (owner.current === null) linkAttempt = begin(provider);
        // The browser is already back: the time in it is over.
        else hold(owner.current, provider);
      } else if (linkAttempt !== null) {
        // Signed in: the buttons stay off until the app leaves the login.
        if (!work.signedIn) end(linkAttempt);
        linkAttempt = null;
      }
    });
    return () => {
      stop();
      // Whatever is still running no longer has a login to speak in.
      lastId.current += 1;
      owner.current = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [begin, end, hold]);

  const start = useCallback(async (provider: SocialProvider) => {
    if (owner.current !== null) return;
    const id = begin(provider);
    const onReturn = () => hold(id, provider);
    try {
      const signedIn = provider === 'apple' && latest.current.appleNative
        ? await signInWithAppleSheet(onReturn)
        : await signInWithBrowser(provider, onReturn);
      // Signed in: the buttons stay off until the app leaves the login.
      if (!signedIn) end(id);
    } catch (err) {
      end(id);
      // Said however long it took, unless the person already tried again.
      if (lastId.current === id) latest.current.onFailed(err);
    }
  }, [begin, end, hold]);

  return { working: attempt?.provider ?? null, start };
}
