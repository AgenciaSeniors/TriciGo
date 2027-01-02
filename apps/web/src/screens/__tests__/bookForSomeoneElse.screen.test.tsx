// ============================================================
// /book for the rider and for somebody else (TG-10), as a person meets it on a phone:
// - who the ride is for, how it is paid and the price are in sight before the tap, by the one button;
// - what is wrong with a field is said at the field, with the focus on it;
// - nothing tells the requester that they are the one who travels;
// - a price that could not be read says so and can be asked for again;
// - the bar keeps its room in the page, and goes back into the page when it would cover it.
// ============================================================

import { act, useState, type ReactNode } from 'react';
import { i18n } from '@tricigo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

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

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', phone: '+5355550199' };
const SECOND = { id: '8b8e2d54-3c1f-4a1c-8e6f-4a7a7a2b3c02', phone: '+5355550198' };
const account = { user: RIDER };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: account.user, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { barFitsWindow } from '@/app/book/RequestBar';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 10_000;
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';
const MOTO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b', slug: 'moto_standard', name_es: 'Moto', is_active: true,
  base_fare_cup: 200, per_km_rate_cup: 90, per_minute_rate_cup: 8, min_fare_cup: 580, max_passengers: 1,
};
const HERE = { latitude: 23.1312, longitude: -82.3641 };

const guest = (key: string, options?: Record<string, unknown>) => tr(`guest_ride.${key}`, { ns: 'web', ...options });
const book = (key: string, options?: Record<string, unknown>) => tr(`book.${key}`, { ns: 'web', ...options });

let backend: FakeSupabase;
let guestRides = true;
let position: { latitude: number; longitude: number } | null = null;

const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const bar = () => document.querySelector<HTMLElement>('.booking-cta')!;
const choices = () => Array.from(bar().querySelectorAll<HTMLButtonElement>('.booking-cta-choices button'));
/** What the two choices of the bar say, without the words only a screen reader hears. */
const summary = () => choices().map((button) => {
  const copy = button.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.sr-only').forEach((node) => node.remove());
  return copy.textContent;
});

function withDraft(draft: Record<string, unknown> = {}) {
  window.history.replaceState({}, '', '/book?service=moto_standard');
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
    ...draft,
  }));
}

async function openWithPrice() {
  await renderScreen(BookPage);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
}

async function chooseGuest() {
  await press(await waitFor(() => getButton(guest('guest')), WAIT_MS));
}

beforeEach(async () => {
  await i18n.changeLanguage('es');
  account.user = RIDER;
  guestRides = true;
  position = null;
  localStorage.clear();
  sessionStorage.clear();
  navigation.router.push.mockReset();
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition: (ok: (p: { coords: typeof HERE }) => void) => {
        const at = position;
        if (at) setTimeout(() => ok({ coords: at }), 0);
        return 1;
      },
      clearWatch: () => undefined,
      getCurrentPosition: () => undefined,
    },
  });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Reina', cross_streets: ['Águila', 'Galiano'], municipality: 'Centro Habana', province: 'La Habana' }]));
  backend.onPath('/rest/v1/platform_config', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.guest_rides_enabled') ? [{ value: guestRides }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO_CONFIG] : []));
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  await backend.signIn(RIDER);
});

afterEach(async () => {
  await i18n.changeLanguage('es');
  window.history.replaceState({}, '', '/');
  localStorage.clear();
  sessionStorage.clear();
});

describe('what is about to be asked for, by the button', () => {
  it('says who it is for, how it is paid and the price, and follows each change', async () => {
    withDraft();
    await openWithPrice();
    await waitFor(() => expect(summary()).toEqual([book('summary_ride_self'), book('payment_cash')]), WAIT_MS);
    // One button for every width, named by what it says.
    expect(document.querySelectorAll('.booking-cta-button')).toHaveLength(1);
    expect(getRequestButton().hasAttribute('aria-label')).toBe(false);
    expect(getRequestButton().textContent).toMatch(/Moto · \d[\d,]* CUP/);

    await chooseGuest();
    expect(summary()[0]).toBe(guest('guest_ride'));
    await typeInto(getField(guest('name')), 'María   Pérez');
    expect(summary()[0]).toBe(guest('ride_for', { name: 'María Pérez' }));

    await press(getButton('Pagar con TriciCoin'));
    expect(summary()[1]).toBe(book('payment_tricicoin'));
  });

  it('each choice takes the rider to where it is made', async () => {
    withDraft();
    await openWithPrice();
    await waitFor(() => expect(choices()).toHaveLength(2), WAIT_MS);
    const [who, payment] = choices();
    await press(payment!);
    expect(document.activeElement?.contains(getButton('Pagar en efectivo'))).toBe(true);
    await press(who!);
    expect(document.activeElement?.contains(getButton(guest('guest')))).toBe(true);
  });

  it('says nothing about who travels while rides for someone else are off', async () => {
    guestRides = false;
    withDraft();
    await openWithPrice();
    expect(summary()).toEqual([book('payment_cash')]);
    expect(screenText()).not.toContain(guest('question'));
  });

  it.each(['es', 'en', 'pt'])('before there is a trip it says what is missing, in %s', async (lng) => {
    await i18n.changeLanguage(lng);
    await renderScreen(BookPage);
    const missing = i18n.t('book.see_estimate_hint', { ns: 'web', lng });
    await waitFor(() => expect(bar().textContent).toContain(missing), WAIT_MS);
    expect(isDisabled(getRequestButton())).toBe(true);
    expect(document.getElementById(getRequestButton().getAttribute('aria-describedby')!)?.textContent).toBe(missing);
    expect(choices()).toHaveLength(0);
  });
});

describe('somebody else travels', () => {
  it('a missing name is said at the name, with the focus there, and nothing is booked', async () => {
    withDraft();
    await openWithPrice();
    await chooseGuest();
    await press(getRequestButton());
    const name = getField(guest('name'));
    expect(document.activeElement).toBe(name);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.getAttribute('aria-describedby')).toBe('guest-ride-name-error');
    expect(document.getElementById('guest-ride-name-error')?.textContent).toBe(guest('invalid_name'));

    await typeInto(name, 'María Pérez');
    await typeInto(getField(guest('phone')), '5212');
    await press(getRequestButton());
    const phone = getField(guest('phone'));
    expect(document.activeElement).toBe(phone);
    expect(phone.getAttribute('aria-describedby')?.split(' ')).toContain('guest-ride-phone-error');
    expect(name.hasAttribute('aria-invalid')).toBe(false);
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(posted()).toHaveLength(0);
  });

  it.each(['es', 'en', 'pt'])('in %s, says who pays and asks for the addresses of the passenger', async (lng) => {
    await i18n.changeLanguage(lng);
    const web = (key: string, options?: Record<string, unknown>) => i18n.t(key, { ns: 'web', lng, ...options }) as string;
    withDraft();
    await openWithPrice();
    await press(await waitFor(() => getButton(web('guest_ride.guest')), WAIT_MS));
    const price = getRequestButton().textContent!.match(/\d[\d,]* CUP/)![0];
    expect(screenText()).toContain(web('guest_ride.payer_cash', { price }));
    await press(getButton(web('book.pay_tricicoin_aria')));
    expect(screenText()).toContain(web('guest_ride.payer_wallet'));

    const [from, to] = Array.from(document.querySelectorAll<HTMLInputElement>('.book-addresses input'));
    expect(from!.placeholder).toBe(web('book.pickup_placeholder_guest'));
    expect(to!.placeholder).toBe(web('book.dropoff_placeholder_guest'));
    await press(getButton(web('guest_ride.self')));
    expect(from!.placeholder).toBe(web('book.pickup_placeholder'));
  });

  it('an option that keeps the ride for the requester says so, instead of dropping the contact in silence', async () => {
    withDraft();
    await openWithPrice();
    await chooseGuest();
    await typeInto(getField(guest('name')), 'María Pérez');
    await typeInto(getField(guest('phone')), '52123456');
    await press(getButton('Pago mixto'));
    expect(screenText()).toContain(guest('question'));
    expect(screenText()).toContain(guest('not_available_now'));
    expect(summary()).toEqual([book('summary_ride_self'), tr('track.paid_mixed_label', { ns: 'web' })]);

    await press(getButton('Pagar en efectivo'));
    await press(getRequestButton());
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), WAIT_MS);
    expect(posted()[0]!.body).not.toHaveProperty('passenger_phone');
  });

  it('a pickup taken from this phone is pointed out, with the way to change it', async () => {
    position = HERE;
    withDraft({ pickup: undefined });
    await openWithPrice();
    const pickup = document.querySelector<HTMLInputElement>('.book-addresses input')!;
    await waitFor(() => expect(pickup.value).toContain('Reina'), WAIT_MS);
    expect(screenText()).not.toContain(guest('change_pickup'));
    await chooseGuest();
    expect(screenText()).toContain('La recogida es donde estás tú ahora: ');
    await press(getButton(guest('change_pickup')));
    expect(document.activeElement).toBe(pickup);
    await typeInto(pickup, 'Obispo');
    expect(screenText()).not.toContain(guest('change_pickup'));
  });

  it('a pickup the requester chose is not questioned', async () => {
    withDraft();
    await openWithPrice();
    await chooseGuest();
    expect(screenText()).not.toContain(guest('change_pickup'));
  });
});

describe('«Cambiar a Moto» on a ride for somebody else', () => {
  const fromTrack = (owner: string) => withDraft({ serviceType: 'moto_standard', owner, guest: { name: 'María Pérez' }, paymentMethod: 'cash' });

  it.each([[true], [false]])('is still for them, and asks only for the phone (switch on: %s)', async (on) => {
    guestRides = on;
    fromTrack(RIDER.id);
    await openWithPrice();
    await waitFor(() => expect(summary()[0]).toBe(guest('ride_for', { name: 'María Pérez' })), WAIT_MS);
    await press(getRequestButton());
    // Never a ride for whoever booked it: the phone is missing, and nothing goes out without it.
    await waitFor(() => expect(getField(guest('phone')).getAttribute('aria-invalid')).toBe('true'));
    expect(posted()).toHaveLength(0);
  });

  it('is still for them, paid as the ride it replaces, with a split payment in Settings', async () => {
    backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, default_payment_method: 'mixed' }]));
    fromTrack(RIDER.id);
    await openWithPrice();
    await waitFor(() => expect(summary()).toEqual([guest('ride_for', { name: 'María Pérez' }), book('payment_cash')]), WAIT_MS);
    await press(getRequestButton());
    await waitFor(() => expect(getField(guest('phone')).getAttribute('aria-invalid')).toBe('true'));
    expect(posted()).toHaveLength(0);
  });

  it.each([
    ['for somebody else', () => fromTrack(SECOND.id)],
    ['for themselves', () => withDraft({ serviceType: 'moto_standard', owner: SECOND.id })],
    ['nobody signed', () => withDraft({ owner: undefined })],
  ])('left by another account of this browser is not opened: %s', async (_whose, leave) => {
    leave();
    await renderScreen(BookPage);
    await waitFor(() => getButton(guest('guest')), WAIT_MS);
    await flush();
    const ends = Array.from(document.querySelectorAll<HTMLInputElement>('.book-addresses input')).map((input) => input.value);
    expect(ends).toEqual(['', '']);
    expect(document.body.innerHTML).not.toContain('María Pérez');
    expect(isDisabled(getRequestButton())).toBe(true);
  });
});

describe('another account signs in with the page open', () => {
  it('starts its own booking: neither the trip nor the passenger of the first one stay', async () => {
    withDraft();
    let draw!: (n: number) => void;
    await renderScreen(function Host() { draw = useState(0)[1]; return <BookPage />; });
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
    const ends = () => Array.from(document.querySelectorAll<HTMLInputElement>('.book-addresses input')).map((input) => input.value);
    expect(ends()[1]).toBe('Calle 21 y O');
    await chooseGuest();
    await typeInto(getField(guest('name')), 'María Pérez');
    account.user = SECOND;
    await backend.signIn(SECOND);
    await act(async () => { draw(1); });
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(true));
    expect(document.body.innerHTML).not.toContain('María Pérez');
    expect(ends()).toEqual(['', '']);
  });
});

describe('a ride that is already under way', () => {
  it.each([[true], [false]])('takes the person to it, instead of the words of the server (switch on: %s)', async (on) => {
    guestRides = on;
    withDraft();
    await openWithPrice();
    const saved = { id: RIDE_ID, customer_id: RIDER.id, status: 'searching', requester_rides_along: true, is_scheduled: false };
    backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST'
      ? json({ code: 'P0001', message: 'customer_has_active_ride' }, { status: 400 }) : restRowsResponse(req, [saved])));
    await press(getRequestButton());
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`));
    expect(screenText()).not.toContain('customer_has_active_ride');
  });
});

describe('what the server refuses in its own words', () => {
  it.each([
    ['ride_rate_limited', () => tr('ui.error_state.rate_limited')],
    ['some_check of the "rides" table', () => tr('errors.generic')],
  ])('%s is said in the language of the page', async (message, said) => {
    withDraft();
    await openWithPrice();
    backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST' ? json({ code: 'P0001', message }, { status: 400 }) : emptyRestResponse(req)));
    await press(getRequestButton());
    await waitFor(() => expect(screenText()).toContain(said()));
    expect(screenText()).not.toContain(message);
  });
});

describe('a price that could not be read', () => {
  const offline = () => backend.onPath('/rest/v1/service_type_configs', () => { throw new TypeError('Failed to fetch'); });
  const online = () => backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO_CONFIG] : []));

  it('says it by the button and asks again on "Reintentar"', async () => {
    offline();
    withDraft();
    await renderScreen(BookPage);
    await waitFor(() => expect(bar().querySelector('[role="alert"]')?.textContent).toBe(book('error_estimate')), WAIT_MS);
    expect(isDisabled(getRequestButton())).toBe(true);
    online();
    await press(getButton(tr('retry', { ns: 'common' })));
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
    expect(bar().querySelector('[role="alert"]')).toBeNull();
  });

  it('comes back by itself when the connection does', async () => {
    offline();
    withDraft();
    await renderScreen(BookPage);
    await waitFor(() => expect(bar().textContent).toContain(book('error_estimate')), WAIT_MS);
    online();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
  });
});

describe('the bar and the page', () => {
  // jsdom has no layout: the heights are the ones measured in Chromium.
  const observers = new Set<() => void>();
  const notify = () => observers.forEach((callback) => callback());
  let height = 124;
  let phone = true;
  beforeEach(() => {
    height = 124;
    phone = true;
    vi.stubGlobal('ResizeObserver', class {
      constructor(private callback: () => void) {}
      observe() { observers.add(this.callback); this.callback(); }
      disconnect() { observers.delete(this.callback); }
      unobserve() {}
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('booking-cta') ? height : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: this.classList.contains('booking-cta') ? height : 0, top: 0, bottom: 0 } as DOMRect;
    });
    vi.stubGlobal('innerHeight', 640);
    vi.stubGlobal('matchMedia', () => ({ matches: phone }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const room = () => document.documentElement.style.getPropertyValue('--covered-bottom');

  it('keeps its height free under the focus and at the end, and goes into the page with large text', async () => {
    withDraft();
    await openWithPrice();
    expect(room()).toBe('124px');
    expect(bar().hasAttribute('data-in-page')).toBe(false);

    height = 336; // 320 px wide with the text at 200%
    await act(async () => { notify(); });
    expect(bar().hasAttribute('data-in-page')).toBe(true);
    expect(room()).toBe('');

    height = 124;
    await act(async () => { notify(); });
    expect(bar().hasAttribute('data-in-page')).toBe(false);
  });

  it('covers nothing on a wide window, where it is not fixed', async () => {
    phone = false;
    withDraft();
    await openWithPrice();
    expect(room()).toBe('');
  });

  it('does not jump back and forth at the limit', () => {
    expect(barFitsWindow(217, 640, false)).toBe(true);
    expect(barFitsWindow(230, 640, false)).toBe(false);
    // Already in the page: a slightly shorter bar stays there.
    expect(barFitsWindow(200, 640, true)).toBe(false);
    expect(barFitsWindow(170, 640, true)).toBe(true);
  });
});
