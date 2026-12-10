// ============================================================
// Panel: /login (TG-121).
//
// The page signs in with the real supabase-js client, whose fetch answers like
// GoTrue (see @tricigo/screen-test/fakeSupabase), so the error the page maps is
// the AuthApiError auth-js builds from the HTTP answer. Google's redirect is
// the only thing stubbed: jsdom cannot navigate to accounts.google.com.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: nav.refresh }),
  useSearchParams: () => nav.params,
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

import AdminLoginPage from '@/app/login/page';

const a = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });

let backend: FakeSupabase;
let oauth: ReturnType<typeof vi.fn>;

/** GoTrue's answer to a failed password sign-in. */
function gotrueError(status: number, errorCode: string | null, msg: string): Response {
  return json({ code: status, ...(errorCode ? { error_code: errorCode } : {}), msg }, { status });
}

function gotrueSession(): Response {
  const now = Math.floor(Date.now() / 1000);
  return json({
    access_token: 'header.eyJzdWIiOiJ1LTEifQ.sig',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: 'refresh',
    user: {
      id: 'u-1',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'persona@example.com',
      app_metadata: {},
      user_metadata: {},
      created_at: new Date(0).toISOString(),
    },
  });
}

function emailField() {
  return getField(a('login.email_placeholder'));
}

function passwordField(): HTMLInputElement {
  const el = document.getElementById('password');
  if (!(el instanceof HTMLInputElement)) throw new Error('no password field');
  return el;
}

async function fillAndSubmit(email = 'persona@example.com', password = 'una-clave') {
  await typeInto(emailField(), email);
  await typeInto(passwordField(), password);
  await press(getButton(a('login.login_button')));
}

function tokenCalls() {
  return backend.requests.filter((r) => r.path.startsWith('/auth/v1/token'));
}

beforeEach(() => {
  backend = installFakeSupabase();
  supa.client = backend.client;
  oauth = vi.fn().mockResolvedValue({ data: { provider: 'google', url: 'https://accounts.google.com/o/oauth2' }, error: null });
  backend.client.auth.signInWithOAuth = oauth as unknown as typeof backend.client.auth.signInWithOAuth;
  nav.params = new URLSearchParams();
});

describe('panel login: layout and fields', () => {
  it('puts Google first, as a plain button, and the e-mail form second', async () => {
    const { container } = await renderScreen(AdminLoginPage);
    const google = getButton(a('login.sign_in_with_google'));
    const submit = getButton(a('login.login_button'));
    expect(google.getAttribute('type')).toBe('button');
    expect(submit.getAttribute('type')).toBe('submit');
    // Google comes before the e-mail field in the page.
    expect(google.compareDocumentPosition(emailField()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('h1')?.textContent).toBe(a('login.title'));
  });

  it('lets the browser and password managers fill the fields', async () => {
    await renderScreen(AdminLoginPage);
    const email = emailField();
    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(email.getAttribute('name')).toBe('email');
    expect(passwordField().getAttribute('autocomplete')).toBe('current-password');
    expect(passwordField().getAttribute('name')).toBe('password');
  });

  it('shows an example address that is nobody real, not one of the team', async () => {
    await renderScreen(AdminLoginPage);
    const placeholder = emailField().getAttribute('placeholder') ?? '';
    expect(placeholder).toMatch(/@example\.com$/);
    expect(placeholder).not.toMatch(/tricigo/i);
  });

  it('shows and hides the password', async () => {
    await renderScreen(AdminLoginPage);
    expect(passwordField().type).toBe('password');
    await press(getButton(a('login.show_password')));
    expect(passwordField().type).toBe('text');
    await press(getButton(a('login.hide_password')));
    expect(passwordField().type).toBe('password');
  });

  it('links "¿Olvidaste tu contraseña?" to /forgot-password', async () => {
    await renderScreen(AdminLoginPage);
    const link = Array.from(document.querySelectorAll('a')).find((l) => l.textContent === a('login.forgot_password'));
    expect(link?.getAttribute('href')).toBe('/forgot-password');
  });
});

describe('panel login: errors in Spanish, never the raw English text', () => {
  const cases: Array<[string, () => Response, string]> = [
    ['wrong password', () => gotrueError(400, 'invalid_credentials', 'Invalid login credentials'), 'auth_errors.wrong_password'],
    ['blocked account', () => gotrueError(400, 'user_banned', 'User is banned'), 'auth_errors.blocked'],
    ['too many attempts', () => gotrueError(429, 'over_request_rate_limit', 'Request rate limit reached'), 'auth_errors.too_many_attempts'],
    ['e-mail not confirmed', () => gotrueError(400, 'email_not_confirmed', 'Email not confirmed'), 'auth_errors.email_not_confirmed'],
    ['server down', () => new Response('Service Unavailable', { status: 503 }), 'auth_errors.network'],
    ['an answer nobody knows', () => gotrueError(400, 'brand_new_code', 'Something new happened'), 'auth_errors.sign_in_failed'],
  ];

  it.each(cases)('%s', async (_name, answer, key) => {
    backend.onPath('/auth/v1/token', () => answer());
    await renderScreen(AdminLoginPage);
    await fillAndSubmit();

    expect(tokenCalls()).toHaveLength(1);
    const alert = document.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(a(key));
    for (const raw of ['Invalid login credentials', 'User is banned', 'Request rate limit', 'Email not confirmed', 'Something new', 'Service Unavailable']) {
      expect(screenText()).not.toContain(raw);
    }
    expect(nav.push).not.toHaveBeenCalled();
    // The buttons work again.
    expect(isDisabled(getButton(a('login.login_button')))).toBe(false);
    expect(isDisabled(getButton(a('login.sign_in_with_google')))).toBe(false);
  });

  it('marks both fields when the e-mail or the password is wrong', async () => {
    backend.onPath('/auth/v1/token', () => gotrueError(400, 'invalid_credentials', 'Invalid login credentials'));
    await renderScreen(AdminLoginPage);
    await fillAndSubmit();
    expect(emailField().getAttribute('aria-invalid')).toBe('true');
    expect(passwordField().getAttribute('aria-invalid')).toBe('true');
    expect(passwordField().getAttribute('aria-describedby')).toBe('login-error');
  });

  it('no connection at all', async () => {
    backend.onPath('/auth/v1/token', () => Promise.reject(new TypeError('Failed to fetch')));
    await renderScreen(AdminLoginPage);
    await fillAndSubmit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(a('auth_errors.network'));
    expect(screenText()).not.toContain('Failed to fetch');
  });

  it('?error=unauthorized (the middleware found the account blocked) says there is no access', async () => {
    nav.params = new URLSearchParams('error=unauthorized');
    await renderScreen(AdminLoginPage);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(a('auth_errors.no_access'));
  });

  it('?error=oauth (Google did not finish) says so in Spanish', async () => {
    nav.params = new URLSearchParams('error=oauth');
    await renderScreen(AdminLoginPage);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(a('auth_errors.google_failed'));
  });

  it('any other ?error= shows nothing', async () => {
    nav.params = new URLSearchParams('error=Invalid%20login%20credentials');
    await renderScreen(AdminLoginPage);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(screenText()).not.toContain('Invalid login credentials');
  });

  it('a Google error is shown in Spanish and the button works again', async () => {
    oauth.mockResolvedValueOnce({
      data: { provider: 'google', url: null },
      error: Object.assign(new Error('Unsupported provider: provider is not enabled'), {
        name: 'AuthApiError',
        status: 400,
        code: 'validation_failed',
      }),
    });
    await renderScreen(AdminLoginPage);
    await press(getButton(a('login.sign_in_with_google')));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(a('auth_errors.google_failed'));
    expect(screenText()).not.toContain('Unsupported provider');
    expect(isDisabled(getButton(a('login.sign_in_with_google')))).toBe(false);
  });
});

describe('panel login: one sign-in at a time', () => {
  it('a second click on "Entrar" while the first is running sends nothing', async () => {
    let answer: (r: Response) => void = () => {};
    backend.onPath('/auth/v1/token', () => new Promise<Response>((resolve) => (answer = resolve)));
    await renderScreen(AdminLoginPage);
    await typeInto(emailField(), 'persona@example.com');
    await typeInto(passwordField(), 'una-clave');
    const submit = getButton(a('login.login_button'));
    await press(submit);

    // Waiting: the button says so, and both buttons are off.
    const waiting = getButton(a('login.logging_in'));
    expect(isDisabled(waiting)).toBe(true);
    expect(waiting.getAttribute('aria-busy')).toBe('true');
    expect(isDisabled(getButton(a('login.sign_in_with_google')))).toBe(true);
    // Even a click that reaches the form (a double click faster than a render) does nothing.
    waiting.closest('form')!.requestSubmit();
    await press(getButton(a('login.sign_in_with_google')));
    expect(tokenCalls()).toHaveLength(1);
    expect(oauth).not.toHaveBeenCalled();

    answer(gotrueSession());
    await flush();
    expect(nav.push).toHaveBeenCalledTimes(1);
  });

  it('a double click on Google opens Google once and waits with a label', async () => {
    let answer: (v: unknown) => void = () => {};
    oauth.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await renderScreen(AdminLoginPage);
    const google = getButton(a('login.sign_in_with_google'));
    google.click();
    google.click();
    await flush();
    expect(oauth).toHaveBeenCalledTimes(1);
    expect(getButton(a('login.google_redirecting')).getAttribute('aria-busy')).toBe('true');
    expect(isDisabled(getButton(a('login.login_button')))).toBe(true);

    // On success the browser is leaving for Google: the button keeps waiting.
    answer({ data: { provider: 'google', url: 'https://accounts.google.com' }, error: null });
    await flush();
    expect(isDisabled(getButton(a('login.google_redirecting')))).toBe(true);
  });
});

describe('panel login: where it goes afterwards', () => {
  it('Google comes back through /auth/callback with the page the person was going to', async () => {
    nav.params = new URLSearchParams('redirect=/drivers');
    await renderScreen(AdminLoginPage);
    await press(getButton(a('login.sign_in_with_google')));
    expect(oauth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback?redirect=%2Fdrivers` },
    });
  });

  it('a redirect to another site goes to the panel home instead', async () => {
    nav.params = new URLSearchParams('redirect=/\\evil.example');
    await renderScreen(AdminLoginPage);
    await press(getButton(a('login.sign_in_with_google')));
    expect(oauth.mock.calls[0]![0].options.redirectTo).toBe(`${window.location.origin}/auth/callback?redirect=%2F`);
  });

  // They only leave the site after the browser resolves their dots.
  it.each(['/a/..//evil.example', '/.//evil.example', '/%2e//evil.example?a=1#b'])(
    'a redirect to another site goes to the panel home instead: %s, with a password or with Google',
    async (redirect) => {
      nav.params = new URLSearchParams({ redirect });
      backend.onPath('/auth/v1/token', () => gotrueSession());
      await renderScreen(AdminLoginPage);
      await fillAndSubmit();
      expect(nav.push.mock.calls).toEqual([['/']]);

      await renderScreen(AdminLoginPage);
      await press(queryAllButtons(a('login.sign_in_with_google')).at(-1)!);
      expect(oauth.mock.calls[0]![0].options.redirectTo).toBe(`${window.location.origin}/auth/callback?redirect=%2F`);
    },
  );

  it('a password sign-in opens the page the person was going to', async () => {
    nav.params = new URLSearchParams('redirect=/rides');
    backend.onPath('/auth/v1/token', () => gotrueSession());
    await renderScreen(AdminLoginPage);
    await fillAndSubmit();
    expect(tokenCalls()[0]!.body).toMatchObject({ email: 'persona@example.com', password: 'una-clave' });
    expect(nav.push).toHaveBeenCalledWith('/rides');
    expect(nav.refresh).toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});
