// ============================================================
// /login shows its form while the session is still being checked (TG-60).
//
// The check runs in the browser after the JavaScript loads, and on a slow phone
// that took seconds of "Cargando..." with nothing else on the page. Now the form
// shows from the first render, and the page only switches to "Cargando..." when
// there is a session, while it sends the person on.
//
// The page also stopped using useSearchParams: Next renders a page that calls
// it only in the browser (the layout's Suspense shows nothing on the server),
// so the server HTML never had the form. The query is read from the URL on
// mount instead.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

// useSearchParams follows the URL, as in Next, so the query cases hold for the
// page before and after this change.
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/login',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const auth = vi.hoisted(() => ({
  state: { user: null as { id: string } | null, isAuthenticated: false, isLoading: true, signOut: async () => undefined },
}));

vi.mock('@/app/providers', () => ({
  useAuth: () => auth.state,
}));

vi.mock('@/lib/webDevice', () => ({
  registerWebLoginDevice: vi.fn(),
}));

import LoginPage from '@/app/login/page';

const PHONE_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar código';
const LEGAL = 'Al continuar, aceptas nuestros';
const SIGNED_IN = { id: '11111111-1111-4111-8111-111111111111' };

function openAt(url: string) {
  window.history.replaceState(null, '', url);
}

beforeEach(() => {
  installFakeSupabase();
  sessionStorage.clear();
  openAt('/login');
  auth.state = { ...auth.state, user: null, isAuthenticated: false, isLoading: true };
});

afterEach(() => {
  openAt('/');
});

describe('web /login before the session check ends', () => {
  it('shows the phone form and the legal line, not only "Cargando..."', async () => {
    await renderScreen(LoginPage);

    expect(getField(PHONE_FIELD)).toBeTruthy();
    expect(getButton(SEND)).toBeTruthy();
    expect(screenText()).toContain(LEGAL);
    expect(screenText()).not.toContain(tr('loading'));
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('with a session it shows "Cargando..." and goes on to /book', async () => {
    auth.state = { ...auth.state, user: SIGNED_IN, isAuthenticated: true, isLoading: false };
    await renderScreen(LoginPage);

    expect(screenText()).toContain(tr('loading'));
    expect(screenText()).not.toContain(LEGAL);
    expect(navigation.router.replace).toHaveBeenCalledWith('/book');
  });
});

describe('web /login reads its query from the URL', () => {
  it('?return= sends a signed-in person back where they were going', async () => {
    openAt('/login?return=/empresas/registro');
    auth.state = { ...auth.state, user: SIGNED_IN, isAuthenticated: true, isLoading: false };
    await renderScreen(LoginPage);

    expect(navigation.router.replace).toHaveBeenCalledWith('/empresas/registro');
  });

  it('?return= with another site is ignored', async () => {
    openAt('/login?return=//evil.example');
    auth.state = { ...auth.state, user: SIGNED_IN, isAuthenticated: true, isLoading: false };
    await renderScreen(LoginPage);

    expect(navigation.router.replace).toHaveBeenCalledWith('/book');
  });

  it('?error=oauth says the provider sign-in did not finish', async () => {
    openAt('/login?error=oauth');
    auth.state = { ...auth.state, isLoading: false };
    await renderScreen(LoginPage);

    expect(screenText()).toContain('No se completó el inicio de sesión con el proveedor');
  });

  it('?ref= keeps the referral code for after the sign-in', async () => {
    openAt('/login?ref=abc123');
    await renderScreen(LoginPage);

    expect(sessionStorage.getItem('tricigo_pending_referral')).toBe('ABC123');
  });
});

describe('web /login source', () => {
  it('does not call useSearchParams, which would keep the page out of the server HTML', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'app', 'login', 'page.tsx'), 'utf8');
    const code = source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/useSearchParams/);
  });
});
