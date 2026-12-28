// ============================================================
// A session whose account cannot be read never shows the login (TG-501).
//
// With a slow or lost connection, whoever entered with Google or Apple, or opened the app an hour
// after its last use without internet, was sent to the login with the session still on the phone.
// The app waits instead, asks again by itself, and lets them sign out.
//
// Real useAuthInit, store, retry and screen; the transport and the phone's storage are fakes.
// ============================================================

import { act } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureStorage, createStorageAdapter, getSupabaseClient } from '@tricigo/api';
import { AccountUnread } from '@tricigo/ui/AccountUnread';
import { advance, flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';

vi.mock('@/lib/authStorage', () => ({}));
const { useAuthInit, retryAccount } = await import('@/hooks/useAuth');
const { useLogout } = await import('@/hooks/useLogout');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const COPY = 'tricigo_driver_user_cache_v1';
const PROFILE_COPY = 'tricigo_driver_profile_cache_v1';
const profile = (id: string) => ({ id: `driver-${id}`, user_id: id, status: 'approved', is_online: true, auto_offline_at: null });
const row = (id: string) => ({ id, full_name: 'Prueba', phone: '+5350000001', role: 'customer', level: 'bronce', is_active: true });
const UNREAD = 'No pudimos cargar tu cuenta';

/** What the layout of the app decides with the store: the wait, the login or the app. */
function App() {
  useAuthInit();
  const logout = useLogout();
  const { isLoading, isAuthenticated, accountUnread } = useAuthStore();
  if (isLoading) return accountUnread ? <AccountUnread onRetry={retryAccount} onSignOut={logout} /> : null;
  return <span>{isAuthenticated ? 'la app' : 'el login'}</span>;
}

let backend: FakeSupabase;
/** What the server answers to the read of an account. */
let answer: (id: string) => Response | Promise<Response>;
const lost = () => json({ code: 'XX000', message: 'boom', details: null, hint: null }, { status: 500 });
const reads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/users')).length;
/** The storage of the phone, with this session in it, none, or one that cannot be read now. */
const phoneKeeps = (session: object | null | 'locked') => configureStorage(createStorageAdapter({
  get: async () => { if (session === 'locked') throw new Error('keychain locked'); return session && JSON.stringify(session); },
  set: async () => {}, remove: async () => {},
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  phoneKeeps(null);
  useDriverStore.getState().reset();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, isInitialized: false, accountUnread: false, sessionUserId: undefined });
  answer = lost;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  backend.onPath('/rest/v1/users', async (req) => {
    const id = /id=eq\.([\w-]+)/.exec(req.path)![1]!;
    const said = await answer(id);
    return said.ok && said.status === 200 && said.headers.get('x-row') ? restRowsResponse(req, [row(id)]) : said;
  });
});
afterEach(() => { vi.useRealTimers(); });
const found = () => new Response('{}', { status: 200, headers: { 'x-row': '1' } });

describe('signed in, with the account not read and no copy of it on the phone', () => {
  it('waits, asks again by itself and enters when the server answers', async () => {
    await backend.signIn({ id: A });
    vi.useFakeTimers();
    await renderScreen(App);
    await advance(1000);
    expect(screenText()).toContain(UNREAD);
    const before = reads();
    await advance(4500);
    expect(reads()).toBeGreaterThan(before);
    expect(screenText()).toContain(UNREAD);
    answer = found;
    await advance(4500);
    expect(screenText()).toBe('la app');
    expect(useAuthStore.getState()).toMatchObject({ user: { id: A }, accountUnread: false });
    const inside = reads();
    await advance(20_000);
    expect(reads()).toBe(inside);
  });

  it('a line that takes 14 seconds for each answer also gets in', async () => {
    await backend.signIn({ id: A });
    vi.useFakeTimers();
    answer = () => new Promise<Response>((resolve) => { setTimeout(() => resolve(found()), 14_000); });
    await renderScreen(App);
    await advance(9000);
    expect(screenText()).not.toContain('el login');
    await advance(24_000);
    expect(screenText()).toBe('la app');
  });

  it('«Reintentar» asks at once, and «Cerrar sesión» goes to the login', async () => {
    await backend.signIn({ id: A });
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toContain(UNREAD));
    const before = reads();
    await press(getButton('Reintentar'));
    expect(reads()).toBe(before + 1);
    await press(getButton('Cerrar sesión'));
    await waitFor(() => expect(screenText()).toBe('el login'));
    expect(useAuthStore.getState()).toMatchObject({ user: null, accountUnread: false, sessionUserId: null });
  });

  it('without an answer to the sign-out, it says so and stays', async () => {
    await backend.signIn({ id: A });
    backend.onPath('/auth/v1/logout', () => json({ message: 'boom' }, { status: 500 }));
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toContain(UNREAD));
    vi.mocked(Toast.show).mockClear();
    await press(getButton('Cerrar sesión'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({ type: 'error', text1: 'Error de conexión. Verifica tu red.' }));
    expect(screenText()).toContain(UNREAD);
  });

  it('an answer that arrives after signing out brings nobody back', async () => {
    await backend.signIn({ id: A });
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toContain(UNREAD));
    let late!: () => void;
    answer = () => new Promise<Response>((resolve) => { late = () => resolve(found()); });
    await act(async () => { void retryAccount(); });
    await act(async () => { await getSupabaseClient().auth.signOut({ scope: 'local' }); });
    await act(async () => { late(); });
    await flush();
    expect(screenText()).toBe('el login');
  });
});

it('the first read of an account failing after another one signed in is not the login of the new one', async () => {
  await backend.signIn({ id: A });
  const held: Record<string, (r: Response) => void> = {};
  answer = (id) => new Promise<Response>((resolve) => { held[id] = resolve; });
  await renderScreen(App);
  await waitFor(() => expect(held[A]).toBeDefined());
  await act(async () => { await backend.signIn({ id: B }); });
  await waitFor(() => expect(held[B]).toBeDefined());
  await act(async () => { held[A]!(lost()); });
  await flush();
  // Neither the login nor "could not load your account": the one of the new account is on its way.
  expect(screenText()).toBe('');
  await act(async () => { held[B]!(found()); });
  await waitFor(() => expect(screenText()).toBe('la app'));
  expect(useAuthStore.getState().user?.id).toBe(B);
});

// GoTrue also says "no session" for the one it keeps, when it expired and could not be renewed.
describe('the library says that there is no session', () => {
  it('with one still on the phone, the copy of its account stays', async () => {
    phoneKeeps({ user: { id: A } });
    await AsyncStorage.setItem(COPY, JSON.stringify(row(A)));
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toBe('la app'));
    await flush();
    expect(screenText()).toBe('la app');
    expect(useAuthStore.getState()).toMatchObject({ user: { id: A }, sessionUserId: A });
    expect(await AsyncStorage.getItem(COPY)).toContain(A);
  });

  it('with one of another account on the phone, the copy is not shown: it waits', async () => {
    phoneKeeps({ user: { id: B } });
    await AsyncStorage.setItem(COPY, JSON.stringify(row(A)));
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toContain(UNREAD));
    expect(useAuthStore.getState()).toMatchObject({ user: null, sessionUserId: B });
  });

  it('with none on the phone, it is the login, and the copy goes', async () => {
    await AsyncStorage.setItem(COPY, JSON.stringify(row(A)));
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toBe('el login'));
    expect(await AsyncStorage.getItem(COPY)).toBeNull();
  });

  it('with a phone that cannot be read now, the copy stays', async () => {
    phoneKeeps('locked');
    await AsyncStorage.setItem(COPY, JSON.stringify(row(A)));
    await renderScreen(App);
    await waitFor(() => expect(screenText()).toBe('la app'));
  });
});

// Two drivers use this phone. The approval of the one who left opens the app for whoever
// enters, so it only counts for its own account (review of #2135, B1).
describe('the profile of the driver who used the phone before', () => {
  /** What `_layout` waits for before it shows a screen or sends to the onboarding. */
  const opens = () => useAuthStore.getState().isAuthenticated && useDriverStore.getState().isProfileLoaded;
  let profileAnswer: (id: string) => Response | Promise<Response>;

  beforeEach(() => {
    profileAnswer = lost;
    backend.onPath('/rest/v1/driver_profiles', async (req) => {
      const id = /user_id=eq\.([\w-]+)/.exec(req.path)?.[1];
      if (!id) return emptyRestResponse(req);
      const said = await profileAnswer(id);
      return said.headers.get('x-row') ? restRowsResponse(req, [profile(id)]) : said;
    });
  });

  it('is not taken from the phone when the account is read at the second try and its profile is not', async () => {
    await AsyncStorage.setItem(COPY, JSON.stringify(row(A)));
    await AsyncStorage.setItem(PROFILE_COPY, JSON.stringify(profile(A)));
    await backend.signIn({ id: B });
    vi.useFakeTimers();
    await renderScreen(App);
    await advance(1000);
    expect(screenText()).toContain(UNREAD);

    answer = found;
    await advance(4500);
    await advance(20_000);

    expect(useAuthStore.getState().user?.id).toBe(B);
    expect(useDriverStore.getState()).toMatchObject({ profile: null, isProfileLoaded: false, profileLoadError: true });
    expect(opens()).toBe(false);
  });

  it('is gone from the screen while the one of the new account is on its way', async () => {
    answer = found;
    profileAnswer = found;
    await backend.signIn({ id: A });
    await renderScreen(App);
    await waitFor(() => expect(useDriverStore.getState().profile?.user_id).toBe(A));
    expect(opens()).toBe(true);

    let late!: () => void;
    profileAnswer = () => new Promise<Response>((resolve) => { late = () => resolve(found()); });
    await act(async () => { await backend.signIn({ id: B }); });
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe(B));

    expect(useDriverStore.getState().profile).toBeNull();
    expect(opens()).toBe(false);

    await waitFor(() => expect(late).toBeDefined());
    await act(async () => { late(); });
    await waitFor(() => expect(useDriverStore.getState().profile?.user_id).toBe(B));
    expect(opens()).toBe(true);
  });

  it('of the same account does open the app without internet', async () => {
    phoneKeeps({ user: { id: A } });
    await AsyncStorage.setItem(COPY, JSON.stringify(row(A)));
    await AsyncStorage.setItem(PROFILE_COPY, JSON.stringify(profile(A)));
    await renderScreen(App);
    await waitFor(() => expect(useDriverStore.getState().profile?.user_id).toBe(A));
    expect(opens()).toBe(true);
  });
});
