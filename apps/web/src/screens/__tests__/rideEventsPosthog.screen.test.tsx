// ============================================================
// The web's ride events reach PostHog, and only with consent (TG-16).
//
// lib/rideEvents.ts sends through the shared trackEvent, which does nothing
// until something calls initAnalytics. On the web that is the cookie banner
// the layout mounts (components/CookieConsent.tsx): after "Aceptar" it starts
// lib/webAnalytics.ts, which loads posthog-js and hands its capture to
// initAnalytics. Before this was wired, every ride event of /book and /track
// was dropped (cross-review pr1375-r2, round 1, P1-1).
//
// Nothing here replaces trackEvent or webAnalytics: only posthog-js itself is a
// fake, so a ride booked on /book has to travel banner → webAnalytics →
// @tricigo/utils/analytics → PostHog to be counted.
// ============================================================

import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureResult } from 'posthog-js';
import { flush, getButton, isDisabled, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const ph = vi.hoisted(() => {
  const instance = { capture: vi.fn(), identify: vi.fn(), reset: vi.fn(), set_config: vi.fn(), get_property: vi.fn(), __loaded: true };
  return { ...instance, init: vi.fn((_key: string, _options: unknown, _name: string) => instance) };
});
// posthog-js is the only fake: webAnalytics loads it with import('posthog-js').
vi.mock('posthog-js', () => ({ default: ph }));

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

// The layout's font loader is a Next compiler feature.
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'font-inter', className: '' }) }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', phone: '+5355550199' };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
  I18nProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

import BookPage from '@/app/book/page';
import RootLayout from '@/app/layout';
import { CookieConsent } from '@/components/CookieConsent';
import { CONSENT_STORAGE_KEY, clearConsent } from '@/lib/cookieConsent';
import { setAnalyticsAccount, startWebAnalytics, stopWebAnalytics } from '@/lib/webAnalytics';
import { trackPromoApplied, trackRideCanceled, trackRideRated, trackRideRequested } from '@/lib/rideEvents';
import { getRequestButton } from './requestButton';

// The whole /book page, over several requests: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 10_000;
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';
const POSTHOG_KEY = 'phc_screen_test_project';

const MOTO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b',
  slug: 'moto_standard',
  name_es: 'Moto',
  is_active: true,
  base_fare_cup: 200,
  per_km_rate_cup: 90,
  per_minute_rate_cup: 8,
  min_fare_cup: 580,
  max_passengers: 1,
};

const REQUESTED = { ride_id: RIDE_ID, service_type: 'moto_standard', payment_method: 'cash', has_promo: false };

let backend: FakeSupabase;

/** /book as the layout shows it: the page and, below, the cookie banner. */
function BookWithBanner() {
  return (
    <>
      <BookPage />
      <CookieConsent />
    </>
  );
}

/** The ride_requested events PostHog received. */
function capturedRideRequested(): unknown[] {
  return ph.capture.mock.calls.filter(([name]) => name === 'ride_requested').map(([, props]) => props);
}

/** PostHog's own last filter (posthogOptions.before_send), as posthog-js runs it on every event. */
function beforeSend(): (e: CaptureResult | null) => CaptureResult | null {
  const options = ph.init.mock.calls[0]?.[1] as { before_send: (e: CaptureResult | null) => CaptureResult | null };
  return options.before_send;
}

function stored(choice: 'all' | 'essential') {
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: 1, choice, at: '2026-12-09T00:00:00.000Z' }));
}

/** /book with a passenger moto ride from a restored draft (so the page has a price); returns the request button. */
async function openMotoRide() {
  window.history.replaceState({}, '', '/book?service=moto_standard');
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
  await renderScreen(BookWithBanner);
  return waitFor(() => {
    const button = getRequestButton();
    expect(isDisabled(button)).toBe(false);
    return button;
  }, WAIT_MS);
}

/** Presses "Solicitar" and waits for the page to go to /track. */
async function book(request: HTMLElement) {
  await press(request);
  await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), WAIT_MS);
  await flush();
}

/** Walks a React element tree without rendering it. */
function containsElementOf(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((child) => containsElementOf(child, type));
  if (!isValidElement(node)) return false;
  const element = node as ReactElement<{ children?: ReactNode }>;
  return element.type === type || containsElementOf(element.props.children, type);
}

beforeEach(async () => {
  localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', POSTHOG_KEY);
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://us.i.posthog.com');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  await backend.signIn(RIDER);
});

afterEach(() => {
  clearConsent();
  stopWebAnalytics();
  vi.unstubAllEnvs();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('the layout', () => {
  it('mounts the cookie banner, the only thing that starts PostHog on the web', () => {
    const tree = RootLayout({ children: <main /> });
    expect(containsElementOf(tree, CookieConsent)).toBe(true);
  });
});

describe('/book, ride_requested in PostHog', () => {
  it('after "Aceptar", the booked ride reaches PostHog with the app\'s properties', async () => {
    const request = await openMotoRide();
    await press(getButton('Aceptar'));
    await waitFor(() => expect(ph.init).toHaveBeenCalledTimes(1), WAIT_MS);
    expect(ph.init).toHaveBeenCalledWith(POSTHOG_KEY, expect.objectContaining({ api_host: 'https://us.i.posthog.com' }), expect.any(String));

    await book(request);

    expect(capturedRideRequested()).toEqual([REQUESTED]);
    // posthog-js runs before_send on it before sending: it lets it through.
    const event = { uuid: 'u', event: 'ride_requested', properties: REQUESTED } as unknown as CaptureResult;
    expect(beforeSend()(event)).toEqual(event);
  });

  it('a stored "Aceptar" starts PostHog on load, and the ride reaches it', async () => {
    stored('all');
    const request = await openMotoRide();
    await waitFor(() => expect(ph.init).toHaveBeenCalledTimes(1), WAIT_MS);
    await book(request);
    expect(capturedRideRequested()).toEqual([REQUESTED]);
  });

  it('without an answer, PostHog is never loaded and the ride is not sent', async () => {
    const request = await openMotoRide();
    expect(getButton('Aceptar')).toBeTruthy();
    await book(request);
    expect(ph.init).not.toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it('with "Solo esenciales", PostHog is never loaded and the ride is not sent', async () => {
    const request = await openMotoRide();
    await press(getButton('Solo esenciales'));
    await book(request);
    expect(ph.init).not.toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();
  });

  it('once the consent is taken back, the ride is not sent', async () => {
    stored('all');
    const request = await openMotoRide();
    await waitFor(() => expect(ph.init).toHaveBeenCalledTimes(1), WAIT_MS);
    await act(async () => { clearConsent(); });
    await waitFor(() => expect(ph.reset).toHaveBeenCalled(), WAIT_MS);

    await book(request);
    expect(capturedRideRequested()).toEqual([]);
    // And posthog-js's own filter drops anything still on its way.
    const event = { uuid: 'u', event: 'ride_requested', properties: REQUESTED } as unknown as CaptureResult;
    expect(beforeSend()(event)).toBeNull();
  });
});

describe('every ride event of the web', () => {
  it('reaches PostHog once the analytics are on, and none before', async () => {
    const send = () => {
      trackRideRequested({ rideId: RIDE_ID, serviceType: 'mensajeria', paymentMethod: 'cash', hasPromo: true });
      trackPromoApplied('BIENVENIDA', 250);
      trackRideCanceled(RIDE_ID, 'changed_mind', { rating_penalized: false, stars_after: null });
      trackRideRated(RIDE_ID, 5);
    };

    send();
    expect(ph.capture).not.toHaveBeenCalled();

    stored('all');
    setAnalyticsAccount(null);
    expect(await startWebAnalytics()).toBe(true);
    send();
    expect(ph.capture.mock.calls.map(([name]) => name)).toEqual([
      'ride_requested',
      'promo_applied',
      'ride_canceled',
      'ride_rated',
    ]);
  });
});
