// ============================================================
// Web /book, a trip longer than the longest ride priced (TG-357, review B1).
// Havana → Varadero has no price for any vehicle. The notice belongs to the
// route: changing the vehicle keeps it, in es/en/pt. A nearby destination
// removes it and the price comes back.
//
// The real page, services and estimate against a fake backend, without the map.
// ============================================================

import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getByText, typeInto, getButton, getField, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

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
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b57', phone: '+5355550157' };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

const WAIT = 15_000;
const NOTICE: Record<string, string> = {
  es: 'El viaje mide más de 50 km, el máximo que hacemos. Cambia la recogida o el destino.',
  en: 'This trip is over 50 km, the longest we do. Change the pickup or the destination.',
  pt: 'A viagem tem mais de 50 km, o máximo que fazemos. Mude o embarque ou o destino.',
};
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a57', slug, is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
      per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
    }] : []);
  });
  await backend.signIn(RIDER);
  window.history.replaceState({}, '', '/book');
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    pickup: { label: 'Capitolio', address: 'Paseo del Prado, La Habana', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Varadero', address: 'Avenida 1ra, Varadero', latitude: 23.1539, longitude: -81.2446 },
  }));
  // A nearby place the rider can pick afterwards.
  localStorage.setItem('tricigo_recent_addresses', JSON.stringify([
    { address: 'Calle O e/ 21 y 23, Vedado', place_name: 'Hotel Nacional', latitude: 23.1436, longitude: -82.3815 },
  ]));
  localStorage.setItem('tricigo_payment_method', 'cash');
});

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  localStorage.clear();
});

describe('web /book, a trip over 50 km (TG-357)', () => {
  it.each(['es', 'en', 'pt'])('in %s, the notice stays when the vehicle changes and goes with a nearby destination', async (lng) => {
    await renderScreen(BookPage);
    await act(async () => { await i18n.changeLanguage(lng); });
    await waitFor(() => expect(screenText()).toContain(NOTICE[lng]), WAIT);

    await press(getButton(/^(Triciclo|Tricycle)/));
    await flush();
    expect(screenText()).toContain(NOTICE[lng]);
    await press(getButton(/^Moto/));
    await flush();
    expect(screenText()).toContain(NOTICE[lng]);

    // A nearby destination: the notice goes and the price comes back.
    await act(async () => { await i18n.changeLanguage('es'); });
    const destination = Array.from(document.querySelectorAll('input')).find((i) => i.value.includes('Varadero'))!;
    await typeInto(destination, '');
    destination.focus();
    await flush();
    await press(await waitFor(() => getByText('Hotel Nacional'), WAIT));
    await waitFor(() => {
      expect(screenText()).not.toContain(NOTICE.es);
      expect(isDisabled(getRequestButton())).toBe(false);
    }, WAIT);
    expect(screenText()).toMatch(/\d[\d,]* CUP/);
  }, 60_000);

  // TG-397: the 50 km count the stops. Before, this trip had a price.
  it('says to change the stop when only the stop makes the trip too long, and prices it again without it', async () => {
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
      pickup: { label: 'Capitolio', address: 'Paseo del Prado, La Habana', latitude: 23.1352, longitude: -82.3597 },
      dropoff: { label: 'Hotel Nacional', address: 'Calle O e/ 21 y 23, Vedado', latitude: 23.1436, longitude: -82.3815 },
    }));
    localStorage.setItem('tricigo_recent_addresses', JSON.stringify([
      { address: 'Avenida 1ra y Calle 56, Varadero', place_name: 'Parque Josone', latitude: 23.1477, longitude: -81.2530 },
    ]));
    await renderScreen(BookPage);
    await waitFor(() => expect(isDisabled(getButton('Solicitar viaje ahora'))).toBe(false), WAIT);

    await press(getButton(/Agregar parada/));
    const stop = Array.from(document.querySelectorAll('input')).find((i) => i.value === '' && /parada/i.test(i.placeholder))!;
    await act(async () => { stop.focus(); });
    await press(await waitFor(() => getByText('Parque Josone'), WAIT));
    const NOTICE_STOPS = 'Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.';
    await waitFor(() => expect(screenText()).toContain(NOTICE_STOPS), WAIT);
    expect(screenText()).not.toContain(NOTICE.es);
    expect(isDisabled(getButton('Solicitar viaje ahora'))).toBe(true);

    await press(getButton(/parada 1$/));
    await waitFor(() => {
      expect(screenText()).not.toContain(NOTICE_STOPS);
      expect(isDisabled(getButton('Solicitar viaje ahora'))).toBe(false);
    }, WAIT);
  }, 60_000);

  it.each(['es', 'en', 'pt'])('in %s, correcting pickup restores the request bar without changing language', async (lng) => {
    localStorage.setItem('tricigo_recent_addresses', JSON.stringify([
      { address: 'Avenida 1ra y Calle 56, Varadero', place_name: 'Parque Josone', latitude: 23.1477, longitude: -81.2530 },
    ]));
    await i18n.changeLanguage(lng);
    await renderScreen(BookPage);

    // A page-wide assertion can pass even when the warning is far from the button. There is one bar for
    // every width: two copies in the page were two buttons for a screen reader to find.
    const requestBars = () => {
      const bars = Array.from(document.querySelectorAll('.booking-cta'));
      expect(bars).toHaveLength(1);
      return bars;
    };
    await waitFor(() => {
      for (const bar of requestBars()) {
        expect(bar.querySelector('[role="alert"]')?.textContent).toBe(NOTICE[lng]);
        expect(bar.querySelector<HTMLButtonElement>('.booking-cta-button')?.disabled).toBe(true);
      }
    }, WAIT);

    const pickup = getField(i18n.t('book.pickup_placeholder', { ns: 'web' }));
    const destination = getField(i18n.t('book.dropoff_placeholder', { ns: 'web' })).value;
    expect(destination).toContain('Varadero');
    await typeInto(pickup, '');
    await act(async () => { pickup.focus(); });
    await press(await waitFor(() => getByText('Parque Josone'), WAIT));

    await waitFor(() => {
      for (const bar of requestBars()) {
        expect(bar.querySelector('[role="alert"]')).toBeNull();
        const button = bar.querySelector<HTMLButtonElement>('.booking-cta-button');
        expect(button?.disabled).toBe(false);
        expect(button?.textContent).toMatch(/\d[\d,]* CUP/);
      }
    }, WAIT);
    expect(i18n.language).toBe(lng);
    expect(getField(i18n.t('book.dropoff_placeholder', { ns: 'web' })).value).toBe(destination);
  }, 60_000);
});
