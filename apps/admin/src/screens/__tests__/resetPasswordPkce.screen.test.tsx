// ============================================================
// Panel: /reset-password with the reset link the panel really sends (TG-121).
//
// The panel asks for the link from the browser: resetPasswordForEmail on its
// @supabase/ssr client, which always uses PKCE and keeps the code verifier in a
// cookie, with a "/PASSWORD_RECOVERY" suffix. The e-mail sends the person to
// /reset-password?code=..., and the client exchanges that code as soon as the page
// creates it (detectSessionInUrl).
//
// Everything runs for real here: the pages, the panel's createBrowserClient,
// @supabase/ssr and auth-js. Only GoTrue is fake, over HTTP, and it checks the
// code against the PKCE challenge like the real one. Nothing emits
// PASSWORD_RECOVERY by hand: auth-js 2.99.1 never emits it on this path.
// ============================================================

import { createHash } from 'node:crypto';
import type { ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupScreens,
  flush,
  getButton,
  getField,
  press,
  renderScreen,
  screenText,
  typeInto,
  waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children?: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

/**
 * In the browser @supabase/ssr keeps one client for the life of the document. Here a
 * "page load" (load()) starts a new one: same cookies, a client of its own.
 */
const page = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@supabase/ssr', async (importOriginal) => {
  const real = await importOriginal<typeof import('@supabase/ssr')>();
  const createBrowserClient = ((url: string, key: string, options?: Record<string, unknown>) => {
    page.client ??= real.createBrowserClient(url, key, { ...options, isSingleton: false });
    return page.client;
  }) as unknown as typeof real.createBrowserClient;
  return { ...real, createBrowserClient };
});

import { createBrowserClient } from '@/lib/supabase-server';
import { clearPasswordRecovery } from '@/lib/passwordRecovery';
import ForgotPasswordPage from '@/app/forgot-password/page';
import ResetPasswordPage from '@/app/reset-password/page';

const a = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });

const USER = {
  id: 'u-1',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'persona@example.com',
  phone: '',
  app_metadata: { provider: 'email' },
  user_metadata: {},
  created_at: new Date(0).toISOString(),
};
const RECOVERY_CODE = 'local-recovery-code';
const NEW_PASSWORD = 'Una-Clave-Larga-1';

let backend: FakeSupabase;
/** GoTrue's flow states: the auth code a redirect carries, and the challenge it was asked with. */
let flows: Map<string, { challenge: string; method: string }>;
let sessions: number;
/** Statuses of the answers to POST /token?grant_type=pkce, in order. */
let pkceAnswers: number[];

function base64url(value: string): string {
  return Buffer.from(value).toString('base64url');
}

function gotrueError(status: number, errorCode: string, msg: string): Response {
  return json({ code: status, error_code: errorCode, msg }, { status });
}

/** A token answer as GoTrue gives it, with a `session_id` claim of its own. */
function sessionAnswer(): Response {
  const now = Math.floor(Date.now() / 1000);
  sessions += 1;
  const claims = { sub: USER.id, role: 'authenticated', aud: 'authenticated', session_id: `session-${sessions}`, iat: now, exp: now + 3600 };
  const accessToken = [base64url(JSON.stringify({ alg: 'none', typ: 'JWT' })), base64url(JSON.stringify(claims)), 'sig'].join('.');
  return json({
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: `refresh-${sessions}`,
    user: USER,
  });
}

/** GoTrue's PKCE check: the verifier the client sends must hash to the challenge of that code. */
function verifierMatches(flow: { challenge: string; method: string }, verifier: string): boolean {
  const sent = flow.method === 'plain' ? verifier : createHash('sha256').update(verifier).digest('base64url');
  return sent === flow.challenge;
}

function tokenAnswer(req: FakeRequest): Response {
  const grant = new URL(req.path, 'https://gotrue.test').searchParams.get('grant_type');
  const body = (req.body ?? {}) as Record<string, string>;
  if (grant === 'password') return sessionAnswer();
  if (grant === 'pkce') {
    const flow = flows.get(body.auth_code ?? '');
    let answer: Response;
    if (!flow) {
      answer = gotrueError(404, 'flow_state_not_found', 'invalid flow state, no valid flow state found');
    } else if (!verifierMatches(flow, body.code_verifier ?? '')) {
      answer = gotrueError(400, 'bad_code_verifier', 'code challenge does not match previously saved code verifier');
    } else {
      flows.delete(body.auth_code!);
      answer = sessionAnswer();
    }
    pkceAnswers.push(answer.status);
    return answer;
  }
  return gotrueError(400, 'unsupported_grant_type', `no grant ${grant}`);
}

function passwordChanges(): FakeRequest[] {
  return backend.requests.filter((r) => r.method === 'PUT' && r.path.startsWith('/auth/v1/user'));
}

function title(): string | undefined {
  return document.querySelector('h1')?.textContent ?? undefined;
}

function clearCookies(): void {
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

/** Ends the page that was open, as leaving it would. */
async function leavePage(): Promise<void> {
  await cleanupScreens();
  const client = page.client as { auth: { stopAutoRefresh(): Promise<void>; broadcastChannel?: { close(): void } | null } } | null;
  if (client) {
    await client.auth.stopAutoRefresh();
    client.auth.broadcastChannel?.close();
  }
  page.client = null;
}

/**
 * Opens `path` as a new page load. Like AdminShell, the panel's client is created
 * before the page renders; the events it fires from then on are returned.
 */
async function load(path: string): Promise<{ client: SupabaseClient; events: string[] }> {
  await leavePage();
  window.history.replaceState(null, '', path);
  const client = createBrowserClient() as unknown as SupabaseClient;
  const events: string[] = [];
  client.auth.onAuthStateChange((event) => {
    events.push(event);
  });
  return { client, events };
}

/** Waits until auth-js is done with the page load: INITIAL_SESSION and `signedIn` SIGNED_IN events. */
async function settled(events: string[], signedIn: number): Promise<void> {
  await waitFor(() => {
    expect(events).toContain('INITIAL_SESSION');
    expect(events.filter((e) => e === 'SIGNED_IN')).toHaveLength(signedIn);
  });
  await flush();
}

/** A normal sign-in in this browser: the panel left open, not a reset link. */
async function signInNormally(): Promise<void> {
  const { client } = await load('/login');
  const { error } = await client.auth.signInWithPassword({ email: USER.email, password: 'la-clave-de-siempre' });
  if (error) throw error;
}

async function fillAndSave(): Promise<void> {
  await typeInto(document.getElementById('newPassword') as HTMLInputElement, NEW_PASSWORD);
  await typeInto(document.getElementById('confirmPassword') as HTMLInputElement, NEW_PASSWORD);
  await press(getButton(a('reset_password.reset_button')));
}

beforeEach(async () => {
  await leavePage();
  clearCookies();
  window.sessionStorage.clear();
  clearPasswordRecovery();
  flows = new Map();
  sessions = 0;
  pkceAnswers = [];
  backend = installFakeSupabase();
  backend.onPath('/auth/v1/recover', (req) => {
    const body = req.body as { code_challenge: string; code_challenge_method: string };
    flows.set(RECOVERY_CODE, { challenge: body.code_challenge, method: body.code_challenge_method });
    return json({});
  });
  backend.onPath('/auth/v1/token', tokenAnswer);
  backend.onPath('/auth/v1/user', () => json(USER));
  backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
  // The page's password_set_at mark, and the account lookups of the entry pages.
  backend.onPath('/rest/v1/users', () => json([{ id: USER.id }]));
});

describe('/reset-password with a real PKCE reset link', () => {
  it('the link asked for on /forgot-password opens the form and changes the password', async () => {
    await load('/forgot-password');
    await renderScreen(ForgotPasswordPage);
    await waitFor(() => getField(a('forgot_password.email_placeholder')));
    await typeInto(getField(a('forgot_password.email_placeholder')), USER.email);
    await press(getButton(a('forgot_password.send_link')));
    await waitFor(() => expect(title()).toBe(a('forgot_password.success_title')));
    expect(flows.has(RECOVERY_CODE)).toBe(true);

    // The person opens the e-mail: GoTrue sends them back with the code.
    const { events } = await load(`/reset-password?code=${RECOVERY_CODE}`);
    await renderScreen(ResetPasswordPage);
    await settled(events, 2);

    expect(pkceAnswers).toEqual([200]);
    expect(events).not.toContain('PASSWORD_RECOVERY');
    expect(title()).toBe(a('reset_password.title'));
    expect(document.getElementById('newPassword')).not.toBeNull();

    await fillAndSave();
    await waitFor(() => expect(title()).toBe(a('reset_password.success_title')));
    expect(passwordChanges().map((r) => (r.body as { password?: string }).password)).toEqual([NEW_PASSWORD]);
    expect(backend.requests.some((r) => r.path.startsWith('/auth/v1/logout') && r.path.includes('scope=global'))).toBe(true);
  });

  it('a normal session that opens /reset-password cannot change the password', async () => {
    await signInNormally();
    const { events } = await load('/reset-password');
    await renderScreen(ResetPasswordPage);
    await settled(events, 1);

    expect(title()).toBe(a('reset_password.needs_link_title'));
    expect(document.getElementById('newPassword')).toBeNull();
    expect(passwordChanges()).toHaveLength(0);
  });

  it('a normal session that asks for a link and opens a made-up code stays out', async () => {
    await signInNormally();
    const first = await load('/reset-password');
    await renderScreen(ResetPasswordPage);
    await settled(first.events, 1);
    await press(getButton(a('reset_password.send_link')));
    await waitFor(() => expect(screenText()).toContain(a('reset_password.link_sent', { email: USER.email })));

    // The recovery verifier is in this browser now, but the code is not the e-mail's.
    const { events } = await load('/reset-password?code=made-up-code');
    await renderScreen(ResetPasswordPage);
    await waitFor(() => expect(events).toContain('INITIAL_SESSION'));
    await flush();

    expect(pkceAnswers).toEqual([404]);
    expect(title()).toBe(a('reset_password.needs_link_title'));
    expect(document.getElementById('newPassword')).toBeNull();
    expect(passwordChanges()).toHaveLength(0);
  });

  it('a code from another PKCE sign-in (Google) does not count as a reset link', async () => {
    const { client } = await load('/login');
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/reset-password`, skipBrowserRedirect: true },
    });
    if (error || !data.url) throw error ?? new Error('no OAuth URL');
    const authorize = new URL(data.url).searchParams;
    flows.set('google-code', {
      challenge: authorize.get('code_challenge') ?? '',
      method: authorize.get('code_challenge_method') ?? '',
    });

    const { events } = await load('/reset-password?code=google-code');
    await renderScreen(ResetPasswordPage);
    await settled(events, 2);

    expect(pkceAnswers).toEqual([200]);
    expect(title()).toBe(a('reset_password.needs_link_title'));
    expect(document.getElementById('newPassword')).toBeNull();
    expect(passwordChanges()).toHaveLength(0);
  });
});
