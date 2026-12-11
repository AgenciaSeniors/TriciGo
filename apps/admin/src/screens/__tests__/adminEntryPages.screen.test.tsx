// ============================================================
// Panel: the rest of the way in (TG-121): /forgot-password, /reset-password,
// /sin-acceso and /invitacion/[token]. Same frame as /login, Supabase errors in
// Spanish, autocomplete on every field, and one action at a time.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { panelHome } from '@tricigo/utils/adminPanelAccess';
import { clearPasswordRecovery, watchPasswordRecovery } from '@/lib/passwordRecovery';
import { tr } from '@tricigo/screen-test/i18n';

const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  route: {} as Record<string, string>,
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: nav.refresh }),
  useSearchParams: () => nav.params,
  useParams: () => nav.route,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children?: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const supa = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase-server', () => ({ createBrowserClient: () => supa.client }));

import ForgotPasswordPage from '@/app/forgot-password/page';
import ResetPasswordPage from '@/app/reset-password/page';
import NoAccessPage from '@/app/sin-acceso/page';
import InvitationPage from '@/app/invitacion/[token]/page';

const a = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });

let backend: FakeSupabase;
let oauth: ReturnType<typeof vi.fn>;

function gotrueError(status: number, errorCode: string, msg: string): Response {
  return json({ code: status, error_code: errorCode, msg }, { status });
}

function alertText(): string | undefined {
  return Array.from(document.querySelectorAll('[role="alert"]'))
    .map((el) => el.textContent ?? '')
    .join(' | ');
}

function byId(id: string): HTMLInputElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLInputElement)) throw new Error(`no input #${id}`);
  return el;
}

beforeEach(() => {
  backend = installFakeSupabase();
  supa.client = backend.client;
  oauth = vi.fn().mockResolvedValue({ data: { provider: 'google', url: 'https://accounts.google.com' }, error: null });
  backend.client.auth.signInWithOAuth = oauth as unknown as typeof backend.client.auth.signInWithOAuth;
  nav.params = new URLSearchParams();
  nav.route = {};
  nav.replace.mockReset();
  clearPasswordRecovery();
  window.sessionStorage.clear();
});

/** The account's own users row, as the entry pages read it (role, is_active). */
function accountRow(role: string, isActive = true) {
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ role, is_active: isActive }]));
}

function hasPasswordUpdate(): boolean {
  return backend.requests.some((r) => r.method === 'PUT' && r.path.startsWith('/auth/v1/user'));
}

describe('/forgot-password', () => {
  it('an account of the panel goes to its home', async () => {
    await backend.signIn({ id: 'u-9', email: 'jefa@example.com' });
    accountRow('operator');
    await renderScreen(ForgotPasswordPage);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(panelHome('operator')));
    expect(document.getElementById('email')).toBeNull();
  });

  it('a signed-in account without a panel role keeps the form', async () => {
    await backend.signIn({ id: 'u-3', email: 'otra@example.com' });
    accountRow('customer');
    await renderScreen(ForgotPasswordPage);
    await waitFor(() => getField(a('forgot_password.email_placeholder')));
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('fills the address from the browser and shows a fictitious example', async () => {
    await renderScreen(ForgotPasswordPage);
    const email = getField(a('forgot_password.email_placeholder'));
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('placeholder')).toMatch(/@example\.com$/);
    expect(document.querySelector('h1')?.textContent).toBe(a('forgot_password.title'));
  });

  it('too many requests: Spanish text, not GoTrue\'s', async () => {
    backend.onPath('/auth/v1/recover', () =>
      gotrueError(429, 'over_email_send_rate_limit', 'For security purposes, you can only request this after 37 seconds.'),
    );
    await renderScreen(ForgotPasswordPage);
    await typeInto(getField(a('forgot_password.email_placeholder')), 'persona@example.com');
    await press(getButton(a('forgot_password.send_link')));
    expect(alertText()).toBe(a('auth_errors.too_many_attempts'));
    expect(screenText()).not.toContain('For security purposes');
  });

  it('sends once on a double submit and then says to check the mail', async () => {
    let answer: (r: Response) => void = () => {};
    backend.onPath('/auth/v1/recover', () => new Promise<Response>((resolve) => (answer = resolve)));
    await renderScreen(ForgotPasswordPage);
    await typeInto(getField(a('forgot_password.email_placeholder')), 'persona@example.com');
    const send = getButton(a('forgot_password.send_link'));
    await press(send);
    send.closest('form')!.requestSubmit();
    await flush();
    expect(isDisabled(getButton(a('forgot_password.sending')))).toBe(true);
    expect(backend.requests.filter((r) => r.path.startsWith('/auth/v1/recover'))).toHaveLength(1);

    answer(json({}));
    await flush();
    expect(document.querySelector('h1')?.textContent).toBe(a('forgot_password.success_title'));
    expect(screenText()).toContain(a('forgot_password.success_message', { email: 'persona@example.com' }));
  });
});

describe('/reset-password', () => {
  /** A normal session: the panel left open, not a reset link. */
  async function signedIn(email = 'persona@example.com') {
    await backend.signIn({ id: 'u-1', email });
    backend.onPath('/rest/v1/users', () => json([{ id: 'u-1' }]));
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  }

  /**
   * The session a reset link opened. auth-js fires PASSWORD_RECOVERY while the shared
   * client starts, before the page exists: createBrowserClient's listener is what keeps it.
   */
  async function signedInFromResetLink() {
    watchPasswordRecovery(backend.client);
    await signedIn();
    const { data } = await backend.client.auth.getSession();
    await (backend.client.auth as unknown as { _notifyAllSubscribers: (e: string, s: unknown) => Promise<void> })
      ._notifyAllSubscribers('PASSWORD_RECOVERY', data.session);
  }

  async function fill(password: string, repeat = password) {
    await typeInto(byId('newPassword'), password);
    await typeInto(byId('confirmPassword'), repeat);
    await press(getButton(a('reset_password.reset_button')));
  }

  it('both fields are new passwords, with show and hide', async () => {
    await renderScreen(ResetPasswordPage);
    expect(byId('newPassword').getAttribute('autocomplete')).toBe('new-password');
    expect(byId('confirmPassword').getAttribute('autocomplete')).toBe('new-password');
    const toggles = Array.from(document.querySelectorAll('button')).filter(
      (b) => b.getAttribute('aria-label') === a('login.show_password'),
    );
    expect(toggles).toHaveLength(2);
    await press(toggles[0]!);
    expect(byId('newPassword').type).toBe('text');
    expect(byId('confirmPassword').type).toBe('password');
  });

  it('a link that no longer works says so and offers a new one', async () => {
    await renderScreen(ResetPasswordPage);
    await fill('Una-Clave-Larga-1');
    expect(alertText()).toContain(a('reset_password.error_no_session'));
    const link = Array.from(document.querySelectorAll('[role="alert"] a'))[0];
    expect(link?.getAttribute('href')).toBe('/forgot-password');
  });

  it('a password that misses a rule is not sent', async () => {
    await signedInFromResetLink();
    await renderScreen(ResetPasswordPage);
    await flush();
    await fill('corta');
    expect(alertText()).toBe(a('reset_password.error_policy'));
    expect(backend.requests.some((r) => r.method === 'PUT' && r.path.startsWith('/auth/v1/user'))).toBe(false);
  });

  it.each([
    ['same password', () => gotrueError(422, 'same_password', 'New password should be different from the old password.'), 'auth_errors.same_password'],
    ['weak password', () => json({ code: 422, error_code: 'weak_password', msg: 'Password is known to be weak', weak_password: { reasons: ['pwned'] } }, { status: 422 }), 'auth_errors.weak_password'],
    ['an unknown answer', () => gotrueError(400, 'brand_new_code', 'Something new happened'), 'auth_errors.password_update_failed'],
  ])('%s: Spanish text, never the raw one', async (_name, answer, key) => {
    await signedInFromResetLink();
    backend.onPath('/auth/v1/user', (req) =>
      req.method === 'PUT'
        ? answer()
        : json({ id: 'u-1', aud: 'authenticated', role: 'authenticated', email: 'persona@example.com', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() }),
    );
    await renderScreen(ResetPasswordPage);
    await flush();
    await fill('Una-Clave-Larga-1');
    expect(alertText()).toBe(a(key));
    for (const raw of ['New password should be', 'known to be weak', 'Something new']) {
      expect(screenText()).not.toContain(raw);
    }
  });

  it('saved: signs out everywhere and offers the login', async () => {
    await signedInFromResetLink();
    await renderScreen(ResetPasswordPage);
    await flush();
    await fill('Una-Clave-Larga-1');
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(a('reset_password.success_title')));
    expect(hasPasswordUpdate()).toBe(true);
    expect(backend.requests.some((r) => r.path.startsWith('/auth/v1/logout') && r.path.includes('scope=global'))).toBe(true);
  });

  it('a session that did not come from a reset link cannot change the password', async () => {
    await signedIn();
    await renderScreen(ResetPasswordPage);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(a('reset_password.needs_link_title')));
    expect(document.getElementById('newPassword')).toBeNull();
    expect(screenText()).toContain(a('reset_password.needs_link', { email: 'persona@example.com' }));
    expect(hasPasswordUpdate()).toBe(false);
  });

  it('a normal session gets a link to its own address instead', async () => {
    let body: unknown = null;
    backend.onPath('/auth/v1/recover', (req) => {
      body = req.body;
      return json({});
    });
    await signedIn();
    await renderScreen(ResetPasswordPage);
    await waitFor(() => getButton(a('reset_password.send_link')));
    await press(getButton(a('reset_password.send_link')));
    await waitFor(() => expect(screenText()).toContain(a('reset_password.link_sent', { email: 'persona@example.com' })));
    expect(JSON.stringify(body)).toContain('persona@example.com');
    expect(hasPasswordUpdate()).toBe(false);
  });

  it('a phone account (no real address) is told how, with no link to send', async () => {
    await signedIn('phone_5355550100@tricigo.app');
    await renderScreen(ResetPasswordPage);
    await waitFor(() => expect(screenText()).toContain(a('reset_password.needs_link_no_email')));
    expect(Array.from(document.querySelectorAll('button')).some((b) => b.textContent === a('reset_password.send_link'))).toBe(false);
  });

  it('the reset link of an earlier session does not open a later one', async () => {
    await signedInFromResetLink();
    await signedIn();
    await renderScreen(ResetPasswordPage);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(a('reset_password.needs_link_title')));
    expect(hasPasswordUpdate()).toBe(false);
  });
});

describe('/sin-acceso', () => {
  it('an account of the panel goes to its home, not to "no access"', async () => {
    await backend.signIn({ id: 'u-9', email: 'jefa@example.com' });
    accountRow('super_admin');
    nav.params = new URLSearchParams('reason=none');
    await renderScreen(NoAccessPage);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith(panelHome('super_admin')));
    expect(screenText()).not.toContain(a('no_access.title'));
  });

  it('a blocked account of the panel still reads its message', async () => {
    await backend.signIn({ id: 'u-9', email: 'jefa@example.com' });
    accountRow('admin', false);
    nav.params = new URLSearchParams('reason=blocked');
    await renderScreen(NoAccessPage);
    await waitFor(() => expect(screenText()).toContain(a('no_access.blocked')));
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('an account without a role is told it can also enter with a code from the invitation', async () => {
    await backend.signIn({ id: 'u-3', email: 'otra@example.com' });
    accountRow('customer');
    nav.params = new URLSearchParams('reason=wrong_account&email=l%E2%80%A6%40gmail.com');
    await renderScreen(NoAccessPage);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(a('no_access.title')));
    const message = a('no_access.wrong_account', { invited: 'l…@gmail.com', account: 'otra@example.com' });
    expect(screenText()).toContain(message);
    expect(message).toContain('código');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('a Google error is shown in Spanish, and Google opens once', async () => {
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
    let answer: (v: unknown) => void = () => {};
    oauth.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await renderScreen(NoAccessPage);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(a('no_access.title')));

    const google = getButton(a('no_access.other_google'));
    google.click();
    google.click();
    await flush();
    expect(oauth).toHaveBeenCalledTimes(1);
    expect(isDisabled(getButton(a('no_access.sign_out')))).toBe(true);

    answer({
      data: { provider: 'google', url: null },
      error: Object.assign(new Error('Unsupported provider: provider is not enabled'), { name: 'AuthApiError', status: 400 }),
    });
    await flush();
    expect(alertText()).toContain(a('auth_errors.google_failed'));
    expect(screenText()).not.toContain('Unsupported provider');
    expect(isDisabled(getButton(a('no_access.other_google')))).toBe(false);
  });
});

describe('/invitacion/[token]', () => {
  const TOKEN = 'a'.repeat(64);

  beforeEach(() => {
    nav.route = { token: TOKEN };
    backend.onPath('/rest/v1/rpc/get_team_invitation', () =>
      json({ status: 'pending', role: 'marketing', inviter_name: 'Ana P.', email_masked: 'l…@gmail.com', expires_at: '2026-12-31T12:00:00Z' }),
    );
  });

  it.each([
    ['not_found', 'invitation.not_found'],
    ['expired', 'invitation.expired'],
    ['canceled', 'invitation.canceled'],
    ['accepted', 'invitation.accepted'],
  ])('an invitation %s offers to sign in', async (status, key) => {
    backend.onPath('/rest/v1/rpc/get_team_invitation', () => json({ status }));
    await renderScreen(InvitationPage);
    await waitFor(() => expect(screenText()).toContain(a(key)));
    const links = Array.from(document.querySelectorAll('a')).map((l) => [l.textContent, l.getAttribute('href')]);
    expect(links).toContainEqual([a('invitation.go_login'), '/login']);
    expect(links.some(([text]) => text === a('invitation.go_panel'))).toBe(false);
  });

  it('a link that is not a token offers to sign in, and the panel to an account of it', async () => {
    nav.route = { token: 'no-es-un-token' };
    await backend.signIn({ id: 'u-9', email: 'jefa@example.com' });
    accountRow('marketing');
    await renderScreen(InvitationPage);
    await waitFor(() =>
      expect(Array.from(document.querySelectorAll('a')).some((l) => l.textContent === a('invitation.go_panel'))).toBe(true),
    );
    const links = Array.from(document.querySelectorAll('a')).map((l) => [l.textContent, l.getAttribute('href')]);
    expect(links).toContainEqual([a('invitation.go_panel'), panelHome('marketing')]);
    expect(links).toContainEqual([a('invitation.go_login'), '/login']);
  });

  it('Google first, then the code option, and a Google error in Spanish', async () => {
    oauth.mockResolvedValueOnce({
      data: { provider: 'google', url: null },
      error: Object.assign(new Error('Unsupported provider: provider is not enabled'), { name: 'AuthApiError', status: 400 }),
    });
    await renderScreen(InvitationPage);
    await waitFor(() => getButton(a('invitation.sign_in')));
    const google = getButton(a('invitation.sign_in'));
    const code = getButton(a('invitation.code_option'));
    expect(google.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await press(google);
    expect(oauth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback?invite=${TOKEN}`, queryParams: { prompt: 'select_account' } },
    });
    expect(alertText()).toContain(a('auth_errors.google_failed'));
    expect(screenText()).not.toContain('Unsupported provider');
  });
});
