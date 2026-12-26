// ============================================================
// /book, a city that exists but is not active (TG-247).
// The server refuses the ride with P0001 "city_not_active" (00238). The rider
// reads it plainly, in the page's language, and the draft stays: pickup,
// destination and vehicle as they were. A request that never reached the
// server keeps its own "no connection" message.
// ============================================================

import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/book',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b02', phone: '+5355550198' };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 10_000;

const MOTO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5c',
  slug: 'moto_standard',
  name_es: 'Moto',
  is_active: true,
  base_fare_cup: 200,
  per_km_rate_cup: 90,
  per_minute_rate_cup: 8,
  min_fare_cup: 580,
  max_passengers: 1,
};

let backend: FakeSupabase;

function rideInserts() {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
}

beforeEach(async () => {
  navigation.router.push.mockReset();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json(
      { code: 'P0001', message: 'city_not_active', details: null, hint: 'The requested ride city is currently disabled by the operator.' },
      { status: 400 },
    );
  });
  await backend.signIn(RIDER);
  window.history.replaceState({}, '', '/book?service=moto_standard');
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
});

async function requestButton() {
  await renderScreen(BookPage);
  return waitFor(() => {
    const button = getRequestButton();
    expect(isDisabled(button)).toBe(false);
    return button;
  }, WAIT_MS);
}

describe('web /book, a city that is not active', () => {
  it.each([
    { lng: 'es', text: 'Todavía no hay viajes en esta ciudad.' },
    { lng: 'en', text: 'There are no rides in this city yet.' },
    { lng: 'pt', text: 'Ainda não há viagens nesta cidade.' },
  ])('says so plainly in $lng and keeps the draft', async ({ lng, text }) => {
    const request = await requestButton();
    await act(async () => { await i18n.changeLanguage(lng); });
    await press(request);

    await waitFor(() => expect(screenText()).toContain(text), WAIT_MS);
    expect(screenText()).not.toContain('city_not_active');
    expect(rideInserts()).toHaveLength(1);
    expect((rideInserts()[0]!.body as Record<string, unknown>).service_type).toBe('moto_standard');
    expect(navigation.router.push).not.toHaveBeenCalled();
    // The draft stays: the same trip and vehicle can be asked for again.
    const fields = Array.from(document.querySelectorAll('input')).map((i) => i.value).join(' | ');
    expect(fields).toContain('Calle 21 y O');
    expect(fields).toContain('Paseo del Prado');
    // And it can be asked for again from the same page.
    await act(async () => { await i18n.changeLanguage('es'); });
    await press(await waitFor(() => getRequestButton(), WAIT_MS));
    await waitFor(() => expect(rideInserts()).toHaveLength(2), WAIT_MS);
    expect((rideInserts()[1]!.body as Record<string, unknown>).service_type).toBe('moto_standard');
  });

  it('a request that never reached the server keeps its no-connection message', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      throw new TypeError('Failed to fetch');
    });
    const request = await requestButton();
    await press(request);

    await waitFor(() => expect(screenText()).toContain('Error de conexión'), WAIT_MS);
    expect(screenText()).not.toContain('Todavía no hay viajes en esta ciudad.');
  });
});
