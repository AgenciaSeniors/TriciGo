// ============================================================
// Web /book with preferences that contradict each other.
//
// The rider app can save "quiet ride" and "conversation welcome" at once. The
// ride carried both, and the driver saw the two chips. Quiet wins.
//
// The real page, services and estimate, against a fake backend. The trip is
// restored from the draft the page keeps in sessionStorage; the map is left out.
// ============================================================

import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// Mapbox GL needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';

const TRICICLO_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DRAFT = {
  pickup: { label: 'Capitolio', address: 'Prado e/ Dragones y San José', latitude: 23.1352, longitude: -82.3597 },
  dropoff: { label: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

it('a ride asked with both saved shows and sends quiet mode only', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('ride_preferences_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []));
  backend.onPath('/rest/v1/customer_profiles', (req) =>
    restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, ride_preferences: { quiet_mode: true, conversation_ok: true, luggage_trunk: true } }]));
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ owner: RIDER.id, ...DRAFT }));
  localStorage.setItem('tricigo_payment_method', 'cash');

  await renderScreen(BookPage);
  await waitFor(() => expect(screenText()).toContain('Silencio'), 15000);
  expect(screenText()).not.toContain('Conversación');

  const request = await waitFor(() => {
    const found = queryAllButtons(/^Solicitar/).find((b) => !b.hasAttribute('disabled'));
    if (!found) throw new Error('no price yet');
    return found;
  }, 15000);
  await press(request);
  const sent = await waitFor(() => {
    const post = backend.requests.find((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    if (!post) throw new Error('not requested yet');
    return post.body as { rider_preferences: unknown } | { rider_preferences: unknown }[];
  }, 15000);
  expect((Array.isArray(sent) ? sent[0] : sent)?.rider_preferences)
    .toEqual({ quiet_mode: true, conversation_ok: false, luggage_trunk: true });
}, 40000);
