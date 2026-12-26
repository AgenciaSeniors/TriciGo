// ============================================================
// Who sees a page of /profile, and what the page says meanwhile (TG-17, TG-18).
//
// Before, the guard asked for the session once, without a catch: a session that
// could not be read left "Cargando..." for good, one that could not be renewed
// for lack of a connection sent the person to the login, and a sign-out or
// another account in another tab changed nothing on the open page. Help, which
// shows nothing of the account, also asked for the login.
// ============================================================

import { act, useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { advance, flush, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const nav = vi.hoisted(() => ({ pathname: '/profile/devices', router: { replace: vi.fn(), push: vi.fn() } }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname, useRouter: () => nav.router }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: React.ReactNode }) => <a href={href}>{children}</a> }));

import ProfileGuard from '@/app/profile/ProfileGuard';
import { SESSION_PATIENCE_MS } from '@/lib/useSession';

const PAGE = 'Mis dispositivos';
const UNREACHABLE = tr('profile.unreachable_title', { ns: 'web' });
const ANA = 'account-ana';
const LUIS = 'account-luis';
/** What auth.getSession() answers when an expired session could not be renewed without a connection. */
const NOT_RENEWED = { data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0) };

let mounts = 0;
/** A page that keeps something it read: it has to be a new one for another account. */
function Page() {
  const [read] = useState(() => `leído ${(mounts += 1)}`);
  useEffect(() => {}, []);
  return <main><h1>{PAGE}</h1><p>{read}</p></main>;
}
const Guarded = () => <ProfileGuard><Page /></ProfileGuard>;

let backend: FakeSupabase;

function visit(path: string) {
  nav.pathname = path;
  window.history.replaceState(null, '', path);
}

beforeEach(() => {
  mounts = 0;
  visit('/profile/devices');
  backend = installFakeSupabase();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

it('sends a visitor without a session to the login, to come back to the same page', async () => {
  visit('/profile/recurring-rides?new=1');
  await renderScreen(Guarded);
  await flush();
  expect(screenText()).not.toContain(PAGE);
  expect(nav.router.replace.mock.calls).toEqual([['/login?return=/profile/recurring-rides%3Fnew%3D1']]);
});

it.each(['/profile/help', '/profile/about'])('opens %s at once without a session', async (path) => {
  visit(path);
  const getSession = vi.spyOn(backend.client.auth, 'getSession');
  await renderScreen(Guarded);
  expect(screenText()).toContain(PAGE);
  expect(getSession).not.toHaveBeenCalled();
  expect(nav.router.replace).not.toHaveBeenCalled();
});

it('draws the frame of the page with one readable status while the session is read', async () => {
  vi.spyOn(backend.client.auth, 'getSession').mockReturnValue(new Promise(() => {}));
  await renderScreen(Guarded);
  expect([...document.querySelectorAll('[role="status"]')].map((el) => el.textContent)).toEqual([tr('loading')]);
  expect(document.querySelector('main')).not.toBeNull();
});

it('without a connection to renew the session: says so, keeps the session and opens again by itself', async () => {
  const getSession = vi.spyOn(backend.client.auth, 'getSession').mockResolvedValue(NOT_RENEWED);
  await renderScreen(Guarded);
  await flush();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(UNREACHABLE);
  expect(nav.router.replace).not.toHaveBeenCalled();

  // Still without a connection: the same message, with its button in place.
  const retry = getButton(tr('retry'));
  retry.focus();
  await press(retry);
  expect(getSession).toHaveBeenCalledTimes(2);
  expect(screenText()).toContain(UNREACHABLE);
  expect(document.activeElement).toBe(retry);

  getSession.mockRestore();
  await backend.signIn({ id: ANA });
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await flush();
  expect(screenText()).toContain(PAGE);
  expect(screenText()).not.toContain(UNREACHABLE);
});

it('does not leave a blank page while the session takes long, and shows the page when it arrives', async () => {
  vi.useFakeTimers();
  let answer!: (value: Awaited<ReturnType<typeof backend.client.auth.getSession>>) => void;
  await backend.signIn({ id: ANA });
  const real = await backend.client.auth.getSession();
  vi.spyOn(backend.client.auth, 'getSession').mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  vi.spyOn(backend.client.auth, 'onAuthStateChange').mockReturnValue({ data: { subscription: { id: 's', callback: () => {}, unsubscribe: () => {} } } });
  await renderScreen(Guarded);
  await advance(SESSION_PATIENCE_MS - 1);
  expect(screenText()).not.toContain(UNREACHABLE);
  await advance(1);
  expect(screenText()).toContain(UNREACHABLE);
  // The read goes on: the button says it is waiting.
  expect(getButton(tr('loading')).getAttribute('aria-busy')).toBe('true');
  await act(async () => { answer(real); });
  expect(screenText()).toContain(PAGE);
  expect(nav.router.replace).not.toHaveBeenCalled();
});

it('a session that cannot be read is not a signed-out visitor', async () => {
  vi.spyOn(backend.client.auth, 'getSession').mockRejectedValue(new Error('storage unavailable'));
  await renderScreen(Guarded);
  await flush();
  expect(screenText()).toContain(UNREACHABLE);
  expect(nav.router.replace).not.toHaveBeenCalled();
});

it('clears the page when the account signs out in this tab or in another one', async () => {
  await backend.signIn({ id: ANA });
  await renderScreen(Guarded);
  await flush();
  expect(screenText()).toContain(PAGE);
  await act(async () => { await backend.client.auth.signOut({ scope: 'local' }); });
  await flush();
  expect(screenText()).not.toContain(PAGE);
  expect(nav.router.replace.mock.calls).toEqual([['/login?return=/profile/devices']]);
});

it('draws the page anew for another account, and not when the same account renews its token', async () => {
  await backend.signIn({ id: ANA });
  await renderScreen(Guarded);
  await flush();
  expect(screenText()).toContain('leído 1');
  await act(async () => { await backend.signIn({ id: ANA }); });
  await flush();
  expect(screenText()).toContain('leído 1');
  await act(async () => { await backend.signIn({ id: LUIS }); });
  await flush();
  expect(screenText()).toContain('leído 2');
});

it('ignores a first read that answers after the person signed in', async () => {
  let answer!: (value: { data: { session: null }; error: null }) => void;
  const getSession = vi.spyOn(backend.client.auth, 'getSession').mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await renderScreen(Guarded);
  getSession.mockRestore();
  await act(async () => { await backend.signIn({ id: ANA }); });
  await flush();
  expect(screenText()).toContain(PAGE);
  await act(async () => { answer({ data: { session: null }, error: null }); });
  await flush();
  expect(screenText()).toContain(PAGE);
  expect(nav.router.replace).not.toHaveBeenCalled();
});
