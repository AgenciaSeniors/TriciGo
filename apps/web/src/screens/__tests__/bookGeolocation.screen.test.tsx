// ============================================================
// /book asks for the location only with a session (TG-59). Lighthouse found
// the page asking for the browser's location permission on load, before it
// knew there was no session and sent the visitor to the login. A permission
// asked without context is often refused, and then booking cannot use it.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b02', phone: '+5355550198' };
const auth = vi.hoisted(() => ({ state: { user: null as unknown, isAuthenticated: false, isLoading: false } }));

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ ...auth.state, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';

const watchPosition = vi.fn(() => 1);
const clearWatch = vi.fn();
const getCurrentPosition = vi.fn();
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // jsdom has no geolocation of its own. The stub stays for the whole file: the
  // page clears its watch when the harness unmounts it, after each test.
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { watchPosition, clearWatch, getCurrentPosition },
  });
});

describe('web /book, the location permission', () => {
  it('without a session, it sends to the login and never asks for the location', async () => {
    auth.state = { user: null, isAuthenticated: false, isLoading: false };

    await renderScreen(BookPage);

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/login?return=/book'));
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('while the session is still loading, it does not ask either', async () => {
    auth.state = { user: null, isAuthenticated: false, isLoading: true };

    await renderScreen(BookPage);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(watchPosition).not.toHaveBeenCalled();
  });

  it('with a session, it follows the location as before', async () => {
    await backend.signIn(RIDER);
    auth.state = { user: RIDER, isAuthenticated: true, isLoading: false };

    await renderScreen(BookPage);

    await waitFor(() => expect(watchPosition).toHaveBeenCalledTimes(1));
    expect(navigation.router.replace).not.toHaveBeenCalledWith('/login?return=/book');
  });
});
