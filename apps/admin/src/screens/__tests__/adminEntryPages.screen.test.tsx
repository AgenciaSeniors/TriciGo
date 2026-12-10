// ============================================================
// Panel: the rest of the way in (TG-121): /forgot-password, /reset-password,
// /sin-acceso and /invitacion/[token]. Same frame as /login, Supabase errors in
// Spanish, autocomplete on every field, and one action at a time.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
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
});

describe('/forgot-password', () => {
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
  async function signedIn() {
    await backend.signIn({ id: 'u-1', email: 'persona@example.com' });
    backend.onPath('/rest/v1/users', () => json([{ id: 'u-1' }]));
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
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
    await signedIn();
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
    await signedIn();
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
    await signedIn();
    await renderScreen(ResetPasswordPage);
    await flush();
    await fill('Una-Clave-Larga-1');
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(a('reset_password.success_title')));
    expect(backend.requests.some((r) => r.path.startsWith('/auth/v1/logout') && r.path.includes('scope=global'))).toBe(true);
  });
});

describe('/sin-acceso', () => {
  it('a Google error is shown in Spanish, and Google opens once', async () => {
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
    let answer: (v: unknown) => void = () => {};
    oauth.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await renderScreen(NoAccessPage);
    expect(document.querySelector('h1')?.textContent).toBe(a('no_access.title'));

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
