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
import { Platform } from 'react-native';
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

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sessionLink(email?: string): string {
  const now = Math.floor(Date.now() / 1000);
  const token = [part({ alg: 'none', typ: 'JWT' }), part({ sub: USER_ID, role: 'authenticated', aud: 'authenticated', session_id: 's1', email, iat: now, exp: now + 3600 }), 'screen-test'].join('.');
  return `${AUTH_REDIRECT_URL}#access_token=${token}&refresh_token=r1&expires_in=3600&token_type=bearer`;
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
  vi.spyOn(authService, 'signInWithGoogle').mockResolvedValue({ provider: 'google', url: 'https://example.invalid/google' });
  vi.spyOn(authService, 'signInWithApple').mockResolvedValue({ provider: 'apple', url: 'https://example.invalid/apple' });
  browsers = [];
  vi.mocked(WebBrowser.openAuthSessionAsync).mockImplementation(() => new Promise<BrowserResult>((resolve, reject) => {
    browsers.push({
      close: async (result) => { await act(async () => { resolve(result); }); await flush(); },
      fail: async (err) => { await act(async () => { reject(err); }); await flush(); },
    });
  }) as never);
});

afterEach(() => { vi.restoreAllMocks(); });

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
    await (await open(GOOGLE)).close({ type: 'success', url: `${AUTH_REDIRECT_URL}#error=access_denied&error_description=The+user+denied` });
    expectFree();
    // What Apple's page sends for its "Cancel".
    await (await open(APPLE)).close({ type: 'success', url: `${AUTH_REDIRECT_URL}?error=user_cancelled_authorize#error=user_cancelled_authorize` });
    expectFree();
    expect(errorToasts()).toHaveLength(0);

    await (await open(GOOGLE)).close({ type: 'success', url: `${AUTH_REDIRECT_URL}#error=access_denied&error_code=user_banned&error_description=User+is+banned` });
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
    await markLoginStarted('email_link', 'ana@example.invalid');
    let outcome: Promise<unknown>;
    await act(async () => { outcome = handleAuthLink(sessionLink('ana@example.invalid')); });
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
    await browsers[0]!.close({ type: 'success', url: `${AUTH_REDIRECT_URL}#error=access_denied&error_code=user_banned` });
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
    await advance(20_000);
    expect(isDisabled(button(APPLE_BUSY))).toBe(true);
    expect(isDisabled(button(GOOGLE))).toBe(true);
    await act(async () => { fail(new Error('boom')); });
    expectFree();
    expect(errorToasts()).toHaveLength(1);
  });
});
