// What /book sends is what the rider confirmed: its discount, its vehicle and payment, and one ride
// for each time they asked (review of TG-10 and TG-18).
import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
const RIDER = vi.hoisted(() => ({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b03', phone: '+5355550199' }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation.router, useSearchParams: () => new URLSearchParams(), usePathname: () => '/book' }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }) }));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 40_000 });
const WAIT_MS = 10_000;
const TRICYCLE = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5c', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 4000, max_passengers: 4,
};
const MOTO = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5e', slug: 'moto_standard', name_es: 'Moto', is_active: true,
  base_fare_cup: 200, per_km_rate_cup: 90, per_minute_rate_cup: 8, min_fare_cup: 580, max_passengers: 1,
};
const book = (key: string, options?: Record<string, unknown>) => tr(`book.${key}`, { ns: 'web', ...options });

let backend: FakeSupabase;
let minFare: number;
let flags: string[];
let config: Record<string, unknown>;
let balance: number;
const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides')).map((r) => r.body as Record<string, unknown>);
const promoCalls = () => backend.requests.filter((r) => r.path.includes('/rpc/validate_promo_code')).map((r) => (r.body as { p_fare_amount: number }).p_fare_amount);
const pick = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('.book-service-pick')].find((b) => name.test(b.textContent ?? ''))!;

beforeEach(async () => {
  navigation.router.push.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  minFare = 4000;
  flags = [];
  config = {};
  balance = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => json({
    valid: true, promotion: { id: 'a1b2c3d4-1111-4111-8111-111111111111', code: 'DIEZ' }, promotion_id: 'a1b2c3d4-1111-4111-8111-111111111111',
    discount_amount: Math.round((req.body as { p_fare_amount: number }).p_fare_amount / 10),
  }));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, flags.some((f) => req.path.includes(`key=eq.${f}`)) ? [{ value: true }] : []));
  backend.onPath('/rest/v1/platform_config', (req) => {
    const key = Object.keys(config).find((k) => req.path.includes(`key=eq.${k}`));
    return restRowsResponse(req, key ? [{ value: config[key] }] : []);
  });
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null }]));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req,
    req.path.includes('slug=eq.triciclo_basico') ? [{ ...TRICYCLE, min_fare_cup: minFare }] : req.path.includes('slug=eq.moto_standard') ? [MOTO] : []));
  backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST'
    ? json({ ...(req.body as object), status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
    : emptyRestResponse(req)));
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
});

async function open() {
  await renderScreen(BookPage);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
}
/** The next price waits until it is let go. */
function holdThePrice() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const asked = { now: false };
  backend.onPath('/rest/v1/pricing_rules', async (req) => {
    if (!asked.now) { asked.now = true; await held; }
    return restRowsResponse(req, []);
  });
  return { release, asked: () => waitFor(() => expect(asked.now).toBe(true), WAIT_MS) };
}

it('the mark goes with the service that is chosen, and only there', async () => {
  const marked = () => [...document.querySelectorAll<HTMLButtonElement>('.book-service-pick')]
    .filter((b) => b.querySelector('svg')).map((b) => [b.getAttribute('aria-pressed'), b.querySelector('.book-service-name')?.textContent]);
  await open();
  expect(marked()).toEqual([['true', 'Triciclo']]);
  await press(pick(/^Moto(?! Deportiva)/));
  await waitFor(() => expect(marked()).toEqual([['true', 'Moto']]));
});

describe('a promotion after the price changes', () => {
  it('is counted again on the new price, in the row and on the button', async () => {
    await open();
    await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,600 CUP'), WAIT_MS);

    // Another band began: "Solicitar" reads the price again and asks to confirm the new one.
    minFare = 2000;
    await press(getRequestButton());
    await waitFor(() => expect(getRequestButton().textContent).toContain('1,800 CUP'), WAIT_MS);
    expect(promoCalls()).toEqual([4000, 2000]);
    expect(posted()).toHaveLength(0);

    await press(getRequestButton());
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]).toMatchObject({ estimated_fare_cup: 2000, discount_amount_cup: 200 });
  });
});

describe('a price that moves a little while it is being asked for', () => {
  /** The code DIEZ on the 4,000 of the tricycle, and the minimum of the server goes to `next`. */
  async function askWith(next: number, promo = true) {
    await open();
    if (promo) {
      await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
      await press(getButton('Aplicar'));
      await waitFor(() => expect(getRequestButton().textContent).toContain('3,600 CUP'), WAIT_MS);
    }
    minFare = next;
    await press(getRequestButton());
  }

  it('with a code, nothing is booked with the discount of the price before', async () => {
    await askWith(4200); // 5 %: without a code it is booked without asking again
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,780 CUP'), WAIT_MS);
    expect(posted()).toHaveLength(0);
    expect(screenText()).toContain(book('price_updated_discount'));
    expect(promoCalls()).toEqual([4000, 4200]);

    await press(getRequestButton());
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]).toMatchObject({ estimated_fare_cup: 4200, discount_amount_cup: 420 });
  });

  it('the button never says the new price with the old discount, not even while the code is counted again', async () => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    await open();
    await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,600 CUP'), WAIT_MS);
    backend.onPath('/rest/v1/rpc/validate_promo_code', async () => {
      await held;
      return json({ valid: true, promotion: { id: 'a1b2c3d4-1111-4111-8111-111111111111', code: 'DIEZ' }, discount_amount: 420 });
    });
    minFare = 4200;
    await press(getRequestButton());
    await waitFor(() => expect(getRequestButton().textContent).toContain('4,200 CUP'), WAIT_MS);
    // Another tap meanwhile books nothing either: the price is not final yet.
    await press(getRequestButton());
    expect(screenText()).toContain(book('wait_promo'));
    expect(posted()).toHaveLength(0);
    answer();
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,780 CUP'), WAIT_MS);
  });

  it('without a discount, up to 5 % is booked without asking again, as in the app', async () => {
    await askWith(4200, false);
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]).toMatchObject({ estimated_fare_cup: 4200 });
  });

  it('with a shared ride, what is taken off counts too: it asks to confirm again', async () => {
    config = { shared_ride_discount_per_seat_pct: '7' };
    await open();
    await press(getButton(new RegExp(book('share_ride'))));
    await waitFor(() => expect(getRequestButton().textContent).not.toContain('4,000 CUP'), WAIT_MS);
    minFare = 4200;
    await press(getRequestButton());
    await waitFor(() => expect(screenText()).toContain(book('price_updated_discount')), WAIT_MS);
    expect(posted()).toHaveLength(0);
  });
});

describe('what changes while it is being asked for', () => {
  it.each([
    ['the payment', () => press(getButton(book('pay_tricicoin_aria')))],
    ['the vehicle', () => press(pick(/Moto/))],
  ])('%s: nothing is booked, and it asks to confirm again', async (_, change) => {
    balance = 50_000;
    await open();
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await change();
    price.release();
    await waitFor(() => expect(screenText()).toContain(book('choice_changed')), WAIT_MS);
    expect(posted()).toHaveLength(0);
    expect(isDisabled(getRequestButton())).toBe(false);
  });
});

describe('a choice taken back while it is being asked for is not the one confirmed', () => {
  const GUEST = { name: 'María Pérez', phone: '+5350000003' };
  async function forSomeoneElse() {
    config = { guest_rides_enabled: true };
    balance = 50_000;
    await open();
    await press(await waitFor(() => getButton(tr('guest_ride.guest', { ns: 'web' })), WAIT_MS));
    const [name, phone] = [...document.querySelectorAll<HTMLInputElement>('fieldset input')];
    await typeInto(name!, GUEST.name);
    await typeInto(phone!, GUEST.phone);
  }
  const forMe = () => [...document.querySelectorAll('.booking-cta-who')].some((b) => b.textContent?.includes(book('summary_ride_self')));

  it('the code is removed: nothing is booked with it', async () => {
    await open();
    await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,600 CUP'), WAIT_MS);
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await press(getButton(book('promo_remove')));
    price.release();
    await waitFor(() => expect(screenText()).toContain(book('choice_changed')), WAIT_MS);
    expect(posted()).toHaveLength(0);
    expect(getRequestButton().textContent).toContain('4,000 CUP');

    await press(getRequestButton());
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]!.promo_code_id ?? null).toBeNull();
    expect(posted()[0]!.discount_amount_cup ?? 0).toBe(0);
  });

  it('the payment goes to one that a guest cannot have and back: the guest is gone, and nobody is booked', async () => {
    await forSomeoneElse();
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await press(getButton(tr('track.paid_mixed_label', { ns: 'web' })));
    await press(getButton(book('wallet_short_pay_cash')));
    await waitFor(() => expect(forMe()).toBe(true));
    price.release();
    await waitFor(() => expect(screenText()).toContain(book('choice_changed')), WAIT_MS);
    expect(posted()).toHaveLength(0);
  });

  it.each([
    ['the vehicle', async () => { await press(pick(/Moto/)); await press(pick(/Triciclo/)); }],
    ['the payment', async () => { await press(getButton(book('pay_tricicoin_aria'))); await press(getButton(book('wallet_short_pay_cash'))); }],
    ['the shared ride', async () => { await press(getButton(new RegExp(book('share_ride')))); await press(getButton(new RegExp(book('share_ride')))); }],
  ])('%s, changed and put back: it asks to confirm again', async (_, change) => {
    balance = 50_000;
    await open();
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await change();
    price.release();
    await waitFor(() => expect(screenText()).toContain(book('choice_changed')), WAIT_MS);
    expect(posted()).toHaveLength(0);
  });

  it('who travels cannot be edited meanwhile', async () => {
    await forSomeoneElse();
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    expect(document.querySelector<HTMLFieldSetElement>('#guest-ride')!.disabled).toBe(true);
    price.release();
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]).toMatchObject({ requester_rides_along: false, passenger_name: GUEST.name });
  });
});

it('a scheduled ride is booked once, however long the next page takes', async () => {
  flags = ['scheduled_rides_enabled'];
  await open();
  await press([...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Programar viaje'))!.querySelector('input')!);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
  await press(getRequestButton());
  await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/rides'), WAIT_MS);
  expect(isDisabled(getRequestButton())).toBe(true);
  getRequestButton().click();
  expect(posted()).toHaveLength(1);
});

it('a scheduled ride that was saved with its answer lost is followed, not booked again, whatever is touched meanwhile', async () => {
  flags = ['scheduled_rides_enabled'];
  balance = 50_000;
  const saved: Record<string, unknown>[] = [];
  let lose = true;
  let letGo: (() => void) | null = null;
  backend.onPath('/rest/v1/rides', async (req) => {
    if (req.method === 'POST') {
      const row = { ...(req.body as object), status: 'searching', created_at: new Date().toISOString() } as Record<string, unknown>;
      saved.push(row);
      if (lose) throw new TypeError('Failed to fetch');
      return json(row, { status: 201 });
    }
    const found = saved.filter((r) => req.path.includes(`id=eq.${r.id}`));
    if (found.length === 0) return emptyRestResponse(req);
    if (lose) throw new TypeError('Failed to fetch');
    await new Promise<void>((resolve) => { letGo = resolve; });
    return restRowsResponse(req, found);
  });
  await open();
  await press([...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Programar viaje'))!.querySelector('input')!);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
  await press(getRequestButton());
  await waitFor(() => expect(saved).toHaveLength(1), WAIT_MS);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
  lose = false;
  await press(getRequestButton());
  await waitFor(() => expect(letGo).not.toBeNull(), WAIT_MS);
  await press(getButton(book('pay_tricicoin_aria')));
  await press(getButton(book('wallet_short_pay_cash')));
  letGo!();
  await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/rides'), WAIT_MS);
  expect(saved).toHaveLength(1);
});

describe('what the page does on its own is not a choice', () => {
  it('its preferences turn out to be on, with none saved: the ride is booked', async () => {
    let on!: () => void;
    const held = new Promise<void>((resolve) => { on = resolve; });
    backend.onPath('/rest/v1/feature_flags', async (req) => {
      if (!req.path.includes('key=eq.ride_preferences_enabled')) return restRowsResponse(req, []);
      await held;
      return restRowsResponse(req, [{ value: true }]);
    });
    await open();
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await act(async () => { on(); await new Promise((resolve) => setTimeout(resolve, 50)); });
    price.release();
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(screenText()).not.toContain(book('choice_changed'));
  });

  it('every price is read again, with a code, and says the same: the ride is booked with its discount', async () => {
    let bicycles!: () => void;
    const held = new Promise<void>((resolve) => { bicycles = resolve; });
    backend.onPath('/rest/v1/platform_config', async (req) => {
      if (!req.path.includes('bicicleta_public')) return restRowsResponse(req, []);
      await held;
      return restRowsResponse(req, [{ value: 'true' }]);
    });
    await open();
    await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,600 CUP'), WAIT_MS);
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await act(async () => { bicycles(); await new Promise((resolve) => setTimeout(resolve, 200)); });
    price.release();
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]).toMatchObject({ estimated_fare_cup: 4000, discount_amount_cup: 400 });
  });
});

it('the way changes while it is being asked for: it says so', async () => {
  await open();
  const price = holdThePrice();
  await press(getRequestButton());
  await price.asked();
  await press(getButton(book('swap_aria')));
  price.release();
  await waitFor(() => expect(screenText()).toContain(book('choice_changed')), WAIT_MS);
  expect(posted()).toHaveLength(0);
});

it('the ride is of whoever asked for it: with another session in the browser, nothing is booked', async () => {
  await open();
  const price = holdThePrice();
  await press(getRequestButton());
  await price.asked();
  await backend.signIn({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b99', phone: '+5355550188' });
  price.release();
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
  expect(posted()).toHaveLength(0);
});

it('says who pays the cash when the balance does not cover a ride for someone else', async () => {
  config = { guest_rides_enabled: true };
  await open();
  await press(await waitFor(() => getButton(tr('guest_ride.guest', { ns: 'web' })), WAIT_MS));
  await press(getButton(book('pay_tricicoin_aria')));
  await waitFor(() => expect(screenText()).toContain(book('wallet_short_msg')), WAIT_MS);
  expect(screenText()).toContain(tr('guest_ride.short_cash', { ns: 'web' }));
});
