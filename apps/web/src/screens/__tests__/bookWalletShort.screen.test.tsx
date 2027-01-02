// ============================================================
// Web /book with TriciCoin and a balance that does not cover the ride (TG-81).
//
// The page used to say nothing until the tap, and then send the rider to
// /wallet without a word. Now it warns before the tap, with "Recargar" and
// "Pagar en efectivo", by the request button.
//
// The real page, services and estimate, against a fake backend. The trip is
// restored from the draft the page keeps in sessionStorage ("Cambiar a Moto"),
// so no address search or map is needed; the map is left out.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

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

// Mapbox GL needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';

const TRICICLO_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const DRAFT = {
  pickup: { label: 'Capitolio', address: 'Prado e/ Dragones y San José', latitude: 23.1352, longitude: -82.3597 },
  dropoff: { label: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

const NOTICE = 'No tienes saldo suficiente. Recarga o paga en efectivo.';

let backend: FakeSupabase;

function walletRow(balance: number) {
  return { balance, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null };
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ owner: RIDER.id, ...DRAFT }));
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, default_payment_method: 'tricicoin' }]));
});

describe('web /book with TriciCoin (TG-81)', () => {
  it('a balance of 0 warns before the tap, and "Pagar en efectivo" switches to cash', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(0)]));

    await renderScreen(BookPage);
    await waitFor(() => expect(screenText()).toContain(NOTICE), 15000);

    // By the request button, once: the page has a single request bar for every width.
    expect(queryAllButtons('Recargar')).toHaveLength(1);
    await press(queryAllButtons('Recargar')[0]!);
    expect(navigation.router.push).toHaveBeenCalledWith('/wallet');

    await press(queryAllButtons('Pagar en efectivo')[0]!);
    await waitFor(() => expect(screenText()).not.toContain(NOTICE));
    expect(getButton('Pagar en efectivo').getAttribute('aria-pressed')).toBe('true');
  }, 30000);

  it('a balance that covers the ride shows no warning', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(10000)]));

    await renderScreen(BookPage);
    await waitFor(() => expect(screenText()).toMatch(/Solicitar.*TriciCoin/), 15000);
    expect(screenText()).not.toContain(NOTICE);
  }, 30000);
});
