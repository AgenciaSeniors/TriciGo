// ============================================================
// The web does not schedule or sell scheduled rides while the apps do not have
// them (TG-132).
//
// - /book shows "Programar viaje" only while `scheduled_rides_enabled` is on.
// - The profile menu shows "Viajes recurrentes" only while
//   `recurring_rides_enabled` is on, as the rider app does (TG-93). The page
//   itself, opened from a link, only says "Próximamente" while it is off.
// - The home, its FAQ (JSON-LD included), the airport pages and /empresas do not
//   promise to schedule or reserve a ride.
//
// useFeatureFlag keeps a value it read for 5 minutes, so each test starts ten
// minutes after the one before.
// ============================================================

import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
const RIDER = vi.hoisted(() => ({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b02', phone: '+5355550199' }));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }));
// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));
vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => ({ ok: false, reason: 'empty' }) }));

import BookPage from '@/app/book/page';
import CompaniesPage from '@/app/empresas/page';
import HomePage from '@/app/page';
import ProfilePage from '@/app/profile/page';
import RecurringRidesPage from '@/app/profile/recurring-rides/page';
import AirportHubPage, { metadata as airportHubMetadata } from '@/app/transporte/aeropuerto-la-habana/page';
import AirportRoutePage, { generateMetadata as airportRouteMetadata } from '@/app/transporte/aeropuerto-la-habana/[destino]/page';
import { getAllRouteSlugs } from '@/lib/airport-routes';
import { getRequestButton } from './requestButton';

const WAIT_MS = 4000;
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6e';
/** A promise to schedule, repeat or reserve a ride. */
const SCHEDULING = /\bprogram(a|ar|as|ado|ados|ada|adas)\b|\breserv(a|ar|as)\b|para más tarde/i;

const TRICICLO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5c',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 400,
  per_km_rate_cup: 150,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const SCHEDULE_TOGGLE = tr('book.schedule_toggle', { ns: 'web' });

let backend: FakeSupabase;
let flags: Record<string, boolean>;

const realNow = Date.now.bind(Date);
let clockOffsetMs = 0;

/** The page asked for this flag, so an absent control is the flag's answer. */
function flagRead(key: string) {
  return waitFor(() => expect(backend.requests.some((r) => r.path.includes(`key=eq.${key}`))).toBe(true), WAIT_MS);
}

beforeEach(async () => {
  clockOffsetMs += 10 * 60 * 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockOffsetMs);
  flags = {};
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => {
    const key = Object.keys(flags).find((k) => req.path.includes(`key=eq.${k}`));
    return restRowsResponse(req, key ? [{ value: flags[key] }] : []);
  });
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  await backend.signIn(RIDER);
});

afterEach(() => {
  vi.mocked(Date.now).mockRestore();
  sessionStorage.clear();
});

describe('web /book, "Programar viaje"', () => {
  beforeEach(() => {
    // A trip the page restores on load, so there is a price and "Solicitar".
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
      dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
    }));
  });

  it('is hidden while the switch is off, and the ride is requested for now', async () => {
    flags = { scheduled_rides_enabled: false };
    await renderScreen(BookPage);
    await flagRead('scheduled_rides_enabled');
    const request = await waitFor(() => {
      const button = getRequestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, WAIT_MS);
    expect(screenText()).not.toContain(SCHEDULE_TOGGLE);

    await press(request);
    const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect((posted()[0]!.body as { scheduled_at?: string | null }).scheduled_at ?? null).toBeNull();
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), WAIT_MS);
  });

  it('is hidden when the switch has no row', async () => {
    await renderScreen(BookPage);
    await flagRead('scheduled_rides_enabled');
    await waitFor(() => getRequestButton(), WAIT_MS);
    expect(screenText()).not.toContain(SCHEDULE_TOGGLE);
  });

  it('comes back with the switch on', async () => {
    flags = { scheduled_rides_enabled: true };
    await renderScreen(BookPage);
    await waitFor(() => expect(screenText()).toContain(SCHEDULE_TOGGLE), WAIT_MS);
  });
});

describe('web profile menu, "Viajes recurrentes"', () => {
  it('is hidden while the switch is off, and the rest of the menu stays', async () => {
    await renderScreen(ProfilePage);
    await waitFor(() => expect(screenText()).toContain(tr('profile.menu_saved_locations', { ns: 'web' })), WAIT_MS);
    await flagRead('recurring_rides_enabled');
    expect(screenText()).not.toContain(tr('profile.menu_recurring_rides', { ns: 'web' }));
    expect(document.querySelector('a[href="/profile/recurring-rides"]')).toBeNull();
    expect(document.querySelector('a[href="/profile/devices"]')).not.toBeNull();
  });

  it('comes back with the switch on', async () => {
    flags = { recurring_rides_enabled: true };
    await renderScreen(ProfilePage);
    await waitFor(() => expect(document.querySelector('a[href="/profile/recurring-rides"]')).not.toBeNull(), WAIT_MS);
  });
});

describe('web /profile/recurring-rides', () => {
  // Both texts are the defaultValue of keys the locale files do not have yet.
  const DESCRIPTION = 'Programa tus viajes habituales';
  const COMING_SOON = 'Próximamente';

  it('only says it is coming while the switch is off', async () => {
    await renderScreen(RecurringRidesPage);
    await flagRead('recurring_rides_enabled');
    await waitFor(() => expect(screenText()).toContain(COMING_SOON), WAIT_MS);
    expect(screenText()).not.toContain(DESCRIPTION);
  });

  it('describes the feature with the switch on', async () => {
    flags = { recurring_rides_enabled: true };
    await renderScreen(RecurringRidesPage);
    await waitFor(() => expect(screenText()).toContain(DESCRIPTION), WAIT_MS);
    expect(screenText()).not.toContain(COMING_SOON);
  });
});

describe('web pages that sell the service', () => {
  it('the home, its FAQ and its JSON-LD do not promise to schedule a ride', async () => {
    await renderScreen(HomePage);
    const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((el) => el.textContent ?? '');
    expect(jsonLd.some((text) => text.includes('"Service"'))).toBe(true);
    expect(screenText()).toContain('Preguntas frecuentes');
    expect(jsonLd.join('\n')).not.toMatch(SCHEDULING);
    expect(screenText()).toContain('Todo lo que puedes hacer');
    expect(screenText()).not.toMatch(SCHEDULING);
  });

  it('/empresas does not offer scheduled deliveries', () => {
    const html = renderToString(<CompaniesPage />);
    expect(html).toContain('operadores logísticos');
    expect(html).not.toMatch(SCHEDULING);
  });

  it('the airport pages say to request the ride, not to reserve it', async () => {
    expect(JSON.stringify(airportHubMetadata)).not.toMatch(SCHEDULING);
    expect(renderToString(await AirportHubPage())).not.toMatch(SCHEDULING);
    expect(getAllRouteSlugs().length).toBeGreaterThan(0);
    for (const destino of getAllRouteSlugs()) {
      const params = Promise.resolve({ destino });
      expect(JSON.stringify(await airportRouteMetadata({ params })), destino).not.toMatch(SCHEDULING);
      expect(renderToString(await AirportRoutePage({ params })), destino).not.toMatch(SCHEDULING);
    }
  });
});
