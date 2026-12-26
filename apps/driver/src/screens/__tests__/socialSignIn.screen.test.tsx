// ============================================================
// Driver login: the Google and Apple buttons (TG-7).
//
// Coming back from the browser without choosing an account left both buttons
// off with "..." for 30 s, and that timer could free the buttons of a later try.
//
// expo-web-browser is a stand-in the test resolves by hand; the login screen,
// useSocialSignIn, authLink and completeAuthCallback are real, against a fake
// GoTrue over HTTP.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as WebBrowser from 'expo-web-browser';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Alert, Platform } from 'react-native';
import Toast from 'react-native-toast-message';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { authService, getSupabaseClient } from '@tricigo/api';
import { PENDING_LOGIN_STORAGE_KEY } from '@tricigo/utils/authCallback';
import { i18n } from '@tricigo/i18n';
import { advance, flush, getByText, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AUTH_REDIRECT_URL, handleAuthLink, markLoginStarted } from '@/lib/authLink';
import LoginScreen from '../../../app/(auth)/login';

const GOOGLE = 'Continuar con Google';
const APPLE = 'Continuar con Apple';
const GOOGLE_BUSY = 'Entrando con Google…';
const APPLE_BUSY = 'Entrando con Apple…';
const USER_ID = '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b07';

type BrowserResult = WebBrowser.WebBrowserAuthSessionResult;
let backend: FakeSupabase;
/** One per browser opened, in order: how each one ends. */
let browsers: Array<{ close: (result: BrowserResult) => Promise<void>; fail: (err: Error) => Promise<void> }>;
/** The return address each tap asked for, in order. GoTrue keeps its query in what it sends back. */
let returns: string[];

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function accessToken({ sub = USER_ID, email, endsIn = 3600 }: { sub?: string; email?: string; endsIn?: number } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  return [part({ alg: 'none', typ: 'JWT' }), part({ sub, role: 'authenticated', aud: 'authenticated', session_id: 's1', email, iat: now, exp: now + endsIn }), 'screen-test'].join('.');
}
/** What the provider sends back to the last tap, or to `to`. */
const lastReturn = () => returns.at(-1) ?? AUTH_REDIRECT_URL;
function sessionLink(token = accessToken(), to = lastReturn()): string {
  return `${to}#access_token=${token}&refresh_token=r1&expires_in=3600&token_type=bearer`;
}
/** As GoTrue sends an error: in the query and in the fragment. */
function errorLink(error: string, to = lastReturn()): string {
  return `${to}${to.includes('?') ? '&' : '?'}${error}#${error}&sb=`;
}

const button = (text: string) => getByText(text).closest('[role="button"]') as HTMLElement;
const errorToasts = () => vi.mocked(Toast.show).mock.calls.filter(([t]) => (t as { type: string }).type === 'error');
const signedInAs = async () => (await getSupabaseClient().auth.getSession()).data.session?.user.id ?? null;

function expectFree() {
  expect(isDisabled(button(GOOGLE))).toBe(false);
  expect(isDisabled(button(APPLE))).toBe(false);
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/auth/v1/user', () => json({ id: USER_ID, aud: 'authenticated', role: 'authenticated', email: '', phone: '', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() }));
  // The real calls only build this URL.
  returns = [];
  vi.spyOn(authService, 'signInWithGoogle').mockImplementation(async (to) => { returns.push(to!); return { provider: 'google', url: 'https://example.invalid/google' }; });
  vi.spyOn(authService, 'signInWithApple').mockImplementation(async (to) => { returns.push(to!); return { provider: 'apple', url: 'https://example.invalid/apple' }; });
  browsers = [];
  vi.mocked(WebBrowser.openAuthSessionAsync).mockImplementation(() => new Promise<BrowserResult>((resolve, reject) => {
    browsers.push({
      close: async (result) => { await act(async () => { resolve(result); }); await flush(); },
      fail: async (err) => { await act(async () => { reject(err); }); await flush(); },
    });
  }) as never);
});

afterEach(() => { vi.restoreAllMocks(); });

const user = () => ({ id: USER_ID, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() });
/** The app goes behind the browser, or comes back (AppState). */
async function appIs(state: 'hidden' | 'visible') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
}

/** GoTrue does not answer about the session until it refuses it. What stays without an answer goes on in the next test. */
function holdSession() {
  let answer!: () => void;
  backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => {
    answer = () => resolve(json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, { status: 403 }));
  }));
  return async () => { await act(async () => { answer(); }); await advance(0); };
}

/** Tap a provider and wait for its browser. */
async function open(label: string) {
  const before = browsers.length;
  await press(button(label));
  await waitFor(() => expect(browsers).toHaveLength(before + 1));
  return browsers[before]!;
}

describe('driver login: Google and Apple in the browser', () => {
  it.each([
    { tapped: GOOGLE, busy: GOOGLE_BUSY, other: APPLE, type: 'dismiss' as const },
    { tapped: GOOGLE, busy: GOOGLE_BUSY, other: APPLE, type: 'cancel' as const },
    { tapped: APPLE, busy: APPLE_BUSY, other: GOOGLE, type: 'dismiss' as const },
  ])('$tapped, and back without an account ($type): both free at once, and no error', async ({ tapped, busy, other, type }) => {
    await renderScreen(LoginScreen);
    const browser = await open(tapped);
    // Only the tapped one says it is working; the other is off and keeps its name.
    expect(isDisabled(button(busy))).toBe(true);
    expect(isDisabled(button(other))).toBe(true);
    expect(screenText()).not.toContain('...');

    await browser.close({ type } as BrowserResult);
    expectFree();
    expect(errorToasts()).toHaveLength(0);
  });

  it('refusing on the provider\'s own page is a choice too; a refusal of ours is said', async () => {
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'success', url: errorLink('error=access_denied&error_description=The+user+denied') });
    expectFree();
    // What Apple's page sends for its "Cancel".
    await (await open(APPLE)).close({ type: 'success', url: errorLink('error=user_cancelled_authorize') });
    expectFree();
    expect(errorToasts()).toHaveLength(0);

    await (await open(GOOGLE)).close({ type: 'success', url: errorLink('error=access_denied&error_code=user_banned&error_description=User+is+banned') });
    expectFree();
    expect(errorToasts()).toHaveLength(1);
  });

  it('a browser that does not open says so and frees the buttons', async () => {
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).fail(new Error('No matching browser activity found'));
    expectFree();
    expect(errorToasts()).toHaveLength(1);
  });

  it('an account chosen signs in, and the buttons stay off until the app leaves the login', async () => {
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'success', url: sessionLink() });
    expect(await signedInAs()).toBe(USER_ID);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    expect(isDisabled(button(APPLE))).toBe(true);
    expect(errorToasts()).toHaveLength(0);
  });

  it('the link that comes after the browser "closed" still signs in without asking, and the tapped button says so', async () => {
    let answer!: () => void;
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => {
      answer = () => resolve(json({ id: USER_ID, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() }));
    }));
    await renderScreen(LoginScreen);
    await (await open(APPLE)).close({ type: 'dismiss' } as BrowserResult);
    expectFree();
    expect(await AsyncStorage.getItem(PENDING_LOGIN_STORAGE_KEY)).not.toBeNull();

    // What the link listener of the app does with the redirect.
    let outcome: Promise<unknown>;
    await act(async () => { outcome = handleAuthLink(sessionLink()); });
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    expect(isDisabled(button(GOOGLE))).toBe(true);

    await act(async () => { answer(); await outcome; });
    expect(await outcome!).toBe('signed_in');
    expect(await signedInAs()).toBe(USER_ID);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
  });

  it('a late link that cannot be used frees the buttons, with its own explanation', async () => {
    backend.onPath('/auth/v1/user', () => json({ code: 'bad_jwt', message: 'invalid JWT' }, { status: 403 }));
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'dismiss' } as BrowserResult);
    await act(async () => { await handleAuthLink(sessionLink()); });
    expectFree();
    expect(errorToasts()).toHaveLength(1);
  });

  it('a link with nobody waiting for it leaves the buttons alone', async () => {
    backend.onPath('/auth/v1/user', () => json({ code: 'bad_jwt', message: 'invalid JWT' }, { status: 403 }));
    await AsyncStorage.setItem(PENDING_LOGIN_STORAGE_KEY, JSON.stringify({ kind: 'oauth', startedAt: Date.now() }));
    await renderScreen(LoginScreen);
    await act(async () => { void handleAuthLink(sessionLink()); });
    expectFree();
    await flush();
  });

  it('an email link that comes after a dismissed try is not a button working', async () => {
    let answer!: () => void;
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => {
      answer = () => resolve(json({ code: 'bad_jwt', message: 'invalid JWT' }, { status: 403 }));
    }));
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'dismiss' } as BrowserResult);
    // The email login, which leaves this screen mounted underneath.
    await markLoginStarted('email_link', { expectedEmail: 'ana@example.invalid' });
    let outcome: Promise<unknown>;
    await act(async () => { outcome = handleAuthLink(sessionLink(accessToken({ email: 'ana@example.invalid' }), AUTH_REDIRECT_URL)); });
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    expectFree();
    await act(async () => { answer(); await outcome; });
  });

  it('the working text follows the language', async () => {
    await renderScreen(LoginScreen);
    const browser = await open(GOOGLE);
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(screenText()).toContain('Signing in with Google…');
    expect(screenText()).toContain('Continue with Apple');
    await act(async () => { await i18n.changeLanguage('pt'); });
    expect(screenText()).toContain('Entrando com o Google…');
    await browser.close({ type: 'cancel' } as BrowserResult);
  });
});

describe('driver login: what comes back answers the tap that asked for it', () => {
  const OTHER_ID = '0b9c4c5e-91d5-4c2f-8a55-6a0f5b1f7d10';
  const marker = () => AsyncStorage.getItem(PENDING_LOGIN_STORAGE_KEY);
  const deliver = async (url: string) => { let outcome: unknown; await act(async () => { outcome = await handleAuthLink(url); }); return outcome; };

  it.each([
    { second: APPLE, busy: APPLE_BUSY },
    { second: GOOGLE, busy: GOOGLE_BUSY },
  ])('the account of a tap replaced by $second does not open, and the new one goes on', async ({ second, busy }) => {
    const ask = vi.spyOn(Alert, 'alert');
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'dismiss' } as BrowserResult);
    const browser = await open(second);
    const waiting = await marker();

    expect(await deliver(sessionLink(accessToken({ sub: OTHER_ID }), returns[0]))).toBe('superseded');
    expect(await signedInAs()).toBeNull();
    expect(await marker()).toBe(waiting);
    expect(isDisabled(button(busy))).toBe(true);
    expect(ask).not.toHaveBeenCalled();

    await browser.close({ type: 'success', url: sessionLink() });
    expect(await signedInAs()).toBe(USER_ID);
    expect(ask).not.toHaveBeenCalled();
    expect(errorToasts()).toHaveLength(0);
  });

  it.each([
    { error: 'error=access_denied&error_code=user_banned&error_description=User+is+banned', says: 'Tu cuenta está bloqueada' },
    { error: 'error=server_error&error_code=unexpected_failure', says: 'Prueba de nuevo' },
    { error: 'error=temporarily_unavailable', says: 'Prueba de nuevo' },
  ])('the browser "closed" and then $error: it is said once', async ({ error, says }) => {
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'dismiss' } as BrowserResult);
    await deliver(errorLink(error));
    await deliver(errorLink(error));
    expect(errorToasts()).toHaveLength(1);
    expect((errorToasts()[0]![0] as { text2: string }).text2).toContain(says);
    expectFree();
  });

  it('the browser and the listener bring the same error: it is said once', async () => {
    await renderScreen(LoginScreen);
    const browser = await open(GOOGLE);
    const url = errorLink('error=access_denied&error_code=user_banned');
    await deliver(url);
    await browser.close({ type: 'success', url });
    expect(errorToasts()).toHaveLength(1);
    expectFree();
  });

  it('nothing is said of a no on the provider\'s page, of the error of a replaced tap or of one nobody asked for', async () => {
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'dismiss' } as BrowserResult);
    expect(await deliver(errorLink('error=access_denied'))).toBe('refused');
    await (await open(APPLE)).close({ type: 'dismiss' } as BrowserResult);
    expect(await deliver(errorLink('error=user_cancelled_authorize'))).toBe('refused');
    expect(await deliver(errorLink('error=access_denied&error_code=user_banned', returns[0]))).toBe('superseded');
    expect(await deliver(errorLink('error=server_error', AUTH_REDIRECT_URL))).toBe('unrequested');
    expect(errorToasts()).toHaveLength(0);
  });

  it('an email link that expired says to ask for another', async () => {
    await markLoginStarted('email_link', { expectedEmail: 'ana@example.invalid' });
    await deliver(errorLink('error=access_denied&error_code=otp_expired', AUTH_REDIRECT_URL));
    expect((errorToasts()[0]![0] as { text2: string }).text2).toContain('Pide uno nuevo');
  });

  it('the browser "closes" while the session opens: the button works until it is open', async () => {
    let answer!: () => void;
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => {
      answer = () => resolve(json({ id: USER_ID, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() }));
    }));
    await renderScreen(LoginScreen);
    const browser = await open(GOOGLE);
    let outcome: Promise<unknown>;
    await act(async () => { outcome = handleAuthLink(sessionLink()); });
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    await browser.close({ type: 'dismiss' } as BrowserResult);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    expect(isDisabled(button(APPLE))).toBe(true);
    await act(async () => { answer(); await outcome; });
    expect(await signedInAs()).toBe(USER_ID);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
  });

  it.each([
    { token: 'invalid', what: 'a token that cannot be read' },
    { token: accessToken({ endsIn: -3 * 3600 }), what: 'one that ended hours ago' },
  ])('$what: it is said once, no session opens and the buttons are free', async ({ token }) => {
    await renderScreen(LoginScreen);
    const browser = await open(GOOGLE);
    const url = sessionLink(token);
    expect(await deliver(url)).toBe('invalid_token');
    await browser.close({ type: 'success', url });
    expect(await signedInAs()).toBeNull();
    expect(errorToasts()).toHaveLength(1);
    expectFree();
  });

  // In Cuba many phones run an hour ahead: a session that lives an hour read as over when it began.
  it('a phone an hour ahead signs in too', async () => {
    backend.onPath('/auth/v1/token', () => json({
      access_token: accessToken(), refresh_token: 'r2', expires_in: 3600, token_type: 'bearer',
      user: { id: USER_ID, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() },
    }));
    await renderScreen(LoginScreen);
    await (await open(GOOGLE)).close({ type: 'success', url: sessionLink(accessToken({ endsIn: -5 })) });
    expect(await signedInAs()).toBe(USER_ID);
    expect(errorToasts()).toHaveLength(0);
  });
});

describe('driver login: each try owns the buttons', () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z') }); });

  it('the 30 s of an earlier try do not free the next one', async () => {
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(20_000);
    await browsers[0]!.close({ type: 'dismiss' } as BrowserResult);
    await press(button(APPLE));
    await advance(0);
    expect(browsers).toHaveLength(2);
    // 30 s after the first tap, 10 s into the second.
    await advance(10_000);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    await browsers[1]!.close({ type: 'dismiss' } as BrowserResult);
    expectFree();
  });

  it('more than 30 s on the provider\'s page: a failure is still said', async () => {
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(45_000);
    await browsers[0]!.close({ type: 'success', url: errorLink('error=access_denied&error_code=user_banned') });
    expectFree();
    expect(errorToasts()).toHaveLength(1);
  });

  it.each([
    // On Android the link can arrive before the overdue 30 s run out.
    { page: 29_000, by: 'the link listener' as const },
    { page: 45_000, by: 'the link listener' as const },
    { page: 45_000, by: 'the browser' as const },
  ])('$page ms on the page and a slow session opened by $by: the button works until it is open', async ({ page, by }) => {
    let answer!: () => void;
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => {
      answer = () => resolve(json({ id: USER_ID, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() }));
    }));
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(page);
    if (by === 'the browser') await browsers[0]!.close({ type: 'success', url: sessionLink() });
    else await act(async () => { void handleAuthLink(sessionLink()); });
    await advance(20_000);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    expect(isDisabled(button(APPLE))).toBe(true);
    await act(async () => { answer(); });
    await advance(0);
    expect(await signedInAs()).toBe(USER_ID);
    expect(errorToasts()).toHaveLength(0);
  });

  it('a try nobody answers ends at 30 s, and what comes later from it does not touch the next one', async () => {
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(30_000);
    expectFree();
    await press(button(APPLE));
    await advance(0);
    expect(browsers).toHaveLength(2);
    await browsers[0]!.close({ type: 'dismiss' } as BrowserResult);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    // Neither does its error.
    await advance(30_000);
    await press(button(GOOGLE));
    await advance(0);
    await browsers[1]!.fail(new Error('late'));
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    expect(errorToasts()).toHaveLength(0);
  });

  it('the page of a try left behind does not open over the next one', async () => {
    let ready!: (page: unknown) => void;
    vi.mocked(authService.signInWithGoogle).mockImplementationOnce(() => new Promise((r) => { ready = r; }) as never);
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(30_000);
    await press(button(APPLE));
    await advance(0);
    expect(browsers).toHaveLength(1);
    await act(async () => { ready({ provider: 'google', url: 'https://example.invalid/google' }); });
    await advance(0);
    expect(browsers).toHaveLength(1);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
  });

  it('the time out of the app does not count: the 30 s start when it is back', async () => {
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(1_000);
    await appIs('hidden');
    await advance(45_000);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    await appIs('visible');
    await advance(29_000);
    expect(isDisabled(button(APPLE))).toBe(true);
    await advance(1_000);
    expectFree();
  });

  // With the buttons back before that, a second account could be opened, and the first one took its place when it ended.
  it.each(['the link listener', 'the browser', 'one after the other'])('while %s opens its session nothing else can start, however slow it is', async (by) => {
    let answer!: () => void;
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => { answer = () => resolve(json(user())); }));
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    if (by === 'the browser') await browsers[0]!.close({ type: 'success', url: sessionLink() });
    else {
      await act(async () => { void handleAuthLink(sessionLink()); });
      await browsers[0]!.close(by === 'the link listener' ? { type: 'dismiss' } as BrowserResult : { type: 'success', url: sessionLink() });
    }
    await advance(60_000);
    expect(isDisabled(button(APPLE))).toBe(true);
    await press(button(APPLE));
    await advance(0);
    expect(browsers).toHaveLength(1);
    await act(async () => { answer(); });
    await advance(0);
    expect(await signedInAs()).toBe(USER_ID);
    // The app did not leave the login (its profile could not be read): they come back.
    await advance(30_000);
    expectFree();
  });

  it('the login closed and opened again while a link opens its session: nothing else can start', async () => {
    let answer!: () => void;
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => { answer = () => resolve(json(user())); }));
    const login = await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    await browsers[0]!.close({ type: 'dismiss' } as BrowserResult);
    await act(async () => { void handleAuthLink(sessionLink()); });
    await login.unmount();
    await renderScreen(LoginScreen);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    await press(button(APPLE));
    await advance(0);
    expect(browsers).toHaveLength(1);
    await act(async () => { answer(); });
    await advance(0);
    expect(await signedInAs()).toBe(USER_ID);
  });

  it('a link that comes when the login was closed and opened again has its button', async () => {
    const refuse = holdSession();
    const login = await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    await login.unmount();
    await renderScreen(LoginScreen);
    expectFree();
    await act(async () => { void handleAuthLink(sessionLink()); });
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    expect(isDisabled(button(APPLE))).toBe(true);
    await refuse();
    expectFree();
  });

  it('the browser "closes" after the session is open: the buttons stay off until the app leaves the login', async () => {
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    await act(async () => { await handleAuthLink(sessionLink()); });
    expect(await signedInAs()).toBe(USER_ID);
    await browsers[0]!.close({ type: 'dismiss' } as BrowserResult);
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
    await press(button(APPLE));
    await advance(0);
    expect(browsers).toHaveLength(1);
  });

  // expo-web-browser takes for its own any link that starts with the address it was given.
  it('the late link of another try does not close the browser of this one', async () => {
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    await browsers[0]!.close({ type: 'dismiss' } as BrowserResult);
    await press(button(APPLE));
    await advance(0);
    const waitsFor = vi.mocked(WebBrowser.openAuthSessionAsync).mock.lastCall![1]!;
    expect(sessionLink(accessToken(), returns[0]).startsWith(waitsFor)).toBe(false);
    expect(sessionLink().startsWith(waitsFor)).toBe(true);
    expect(errorLink('error=access_denied').startsWith(waitsFor)).toBe(true);
  });

  it('the system and the browser bring the same link and it is refused: asked once, said once', async () => {
    const answers: Array<() => void> = [];
    backend.onPath('/auth/v1/user', () => new Promise<Response>((resolve) => {
      answers.push(() => resolve(json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, { status: 403 })));
    }));
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    const url = sessionLink();
    await act(async () => { void handleAuthLink(url); });
    await browsers[0]!.close({ type: 'success', url });
    await act(async () => { answers[0]!(); });
    await advance(0);
    expect(answers).toHaveLength(1);
    expect(errorToasts()).toHaveLength(1);
    expectFree();
  });

  it('a session that nobody answers does not leave the buttons off for good', async () => {
    const refuse = holdSession();
    await renderScreen(LoginScreen);
    await press(button(GOOGLE));
    await advance(0);
    await act(async () => { void handleAuthLink(sessionLink()); });
    await advance(120_000);
    expectFree();
    await refuse();
  });
});

describe('driver login: the native Apple sheet (iPhone)', () => {
  const android = Platform.OS;
  beforeEach(() => {
    (Platform as { OS: string }).OS = 'ios';
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValue(true);
  });
  afterEach(() => {
    (Platform as { OS: string }).OS = android;
    vi.mocked(AppleAuthentication.isAvailableAsync).mockResolvedValue(false);
  });

  it('closing the sheet frees both buttons with no error; a failure is said', async () => {
    let reject!: (err: Error) => void;
    vi.mocked(AppleAuthentication.signInAsync).mockImplementation(() => new Promise((_, r) => { reject = r; }) as never);
    await renderScreen(LoginScreen);
    await waitFor(() => button(APPLE));
    await press(button(APPLE));
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    expect(isDisabled(button(GOOGLE))).toBe(true);
    await act(async () => { reject(Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' })); });
    expectFree();
    expect(errorToasts()).toHaveLength(0);

    await press(button(APPLE));
    await act(async () => { reject(Object.assign(new Error('boom'), { code: 'ERR_REQUEST_FAILED' })); });
    expectFree();
    expect(errorToasts()).toHaveLength(1);
    expect(browsers).toHaveLength(0);
  });

  it.each(['another try', 'the app out of the login'])('the credential of a try left behind by %s is not exchanged', async (by) => {
    vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z') });
    let resolve!: (credential: unknown) => void;
    vi.mocked(AppleAuthentication.signInAsync).mockImplementation(() => new Promise((r) => { resolve = r; }) as never);
    const exchange = vi.spyOn(authService, 'signInWithAppleIdToken').mockResolvedValue({} as never);
    const screen = await renderScreen(LoginScreen);
    await advance(0);
    await press(button(APPLE));
    await advance(30_000);
    if (by === 'another try') await press(button(GOOGLE));
    else await screen.unmount();
    await act(async () => { resolve({ identityToken: 'screen-test', fullName: null }); });
    await advance(0);
    expect(exchange).not.toHaveBeenCalled();
  });

  it('a sheet that was not open yet does not open over the next try', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z') });
    vi.mocked(AppleAuthentication.signInAsync).mockClear();
    let stored!: () => void;
    await renderScreen(LoginScreen);
    await advance(0);
    vi.spyOn(AsyncStorage, 'setItem').mockImplementationOnce(() => new Promise<void>((r) => { stored = r; }));
    await press(button(APPLE));
    await advance(30_000);
    await press(button(GOOGLE));
    await act(async () => { stored(); });
    await advance(0);
    expect(AppleAuthentication.signInAsync).not.toHaveBeenCalled();
    expect(isDisabled(button(GOOGLE_BUSY))).toBe(true);
  });

  it('more than 30 s in the sheet: the exchange has the button, and its failure is said', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z') });
    let resolve!: (credential: unknown) => void;
    let fail!: (err: Error) => void;
    vi.mocked(AppleAuthentication.signInAsync).mockImplementation(() => new Promise((r) => { resolve = r; }) as never);
    vi.spyOn(authService, 'signInWithAppleIdToken').mockImplementation(() => new Promise((_, r) => { fail = r; }) as never);
    await renderScreen(LoginScreen);
    await advance(0);
    await press(button(APPLE));
    await advance(45_000);
    await act(async () => { resolve({ identityToken: 'screen-test', fullName: null }); });
    await advance(60_000);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    expect(isDisabled(button(GOOGLE))).toBe(true);
    await act(async () => { fail(new Error('boom')); });
    expectFree();
    expect(errorToasts()).toHaveLength(1);
  });

  it('the login closed and opened again during the exchange: nothing else can start until it ends', async () => {
    let fail!: (err: Error) => void;
    vi.mocked(AppleAuthentication.signInAsync).mockResolvedValue({ identityToken: 'screen-test', fullName: null } as never);
    vi.spyOn(authService, 'signInWithAppleIdToken').mockImplementation(() => new Promise((_, r) => { fail = r; }) as never);
    const login = await renderScreen(LoginScreen);
    await waitFor(() => button(APPLE));
    await press(button(APPLE));
    await waitFor(() => expect(fail).toBeTypeOf('function'));
    await login.unmount();
    await renderScreen(LoginScreen);
    await waitFor(() => button(APPLE_BUSY));
    expect(isDisabled(button(GOOGLE))).toBe(true);
    await press(button(GOOGLE));
    await flush();
    expect(browsers).toHaveLength(0);
    expect(errorToasts()).toHaveLength(0);
    await act(async () => { fail(new Error('boom')); });
    expectFree();
    // The login that started it is gone: the one in sight says it, once.
    expect(errorToasts()).toHaveLength(1);
  });

  it('signed in with the sheet, the buttons stay off until the app leaves the login, or 30 s', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z') });
    vi.mocked(AppleAuthentication.signInAsync).mockResolvedValue({ identityToken: 'screen-test', fullName: null } as never);
    vi.spyOn(authService, 'signInWithAppleIdToken').mockResolvedValue({} as never);
    await renderScreen(LoginScreen);
    await advance(0);
    await press(button(APPLE));
    await advance(29_000);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    await advance(1_000);
    expectFree();
    expect(errorToasts()).toHaveLength(0);
  });
});
