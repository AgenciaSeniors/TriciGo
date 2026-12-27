// ============================================================
// A ride for later on the web (TG-90).
//
// /book: the field is Cuba's clock whatever the browser's zone, says so, and the
// price is the one of that hour. An hour that is too close, or no hour, is not sent.
// /rides/[id]: the ride says its hour and can be canceled.
//
// The browser is in Madrid. Before TG-90 "3:30" there booked 3:30 of Madrid.
// ============================================================

import { ScheduledRideCard } from '@/components/ScheduledRideCard';
import type { FareEstimate, Ride } from '@tricigo/types';
import { ScheduleRideField } from '@/components/ScheduleRideField';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { getButton, getByText, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { fareReasonsOnScreen, fareWaitOnScreen } from '@tricigo/screen-test/fare-backend';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { scheduleToField } from '@tricigo/utils';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
const RIDER = vi.hoisted(() => ({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b03', phone: '+5355550199' }));
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6f';

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6f' }),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null })); // the map needs a real browser
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import RideDetailPage from '@/app/rides/[id]/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 8000;

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

// Every hour costs 1,250 CUP, except from 3 to 4 in the morning: 2,000.
const CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5c', slug: 'triciclo_basico', service_type: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DAWN = { ...CONFIG, id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5d', min_fare_cup: 2000, per_wait_minute_rate_cup: 60, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };

// Every test starts at 22:57 in Cuba, whatever time the suite runs: an hour from then, on the next
// five minutes, is already tomorrow. A run at that hour failed on CI while the test worked out the day
// with its own sum. Only Date is faked, and it keeps moving with real time: waitFor and the page's own
// timers still run.
const NOW = new Date('2026-12-24T02:57:00Z');
/** What the field offers first at that hour (defaultScheduleAt), on Cuba's clock. */
const OFFERED = '2026-12-24T00:00';
// Three days from then in Cuba, at 3:30 in the morning.
const DAY = scheduleToField(new Date(NOW.getTime() + 3 * 86_400_000)).slice(0, 10);

let backend: FakeSupabase;
const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const field = () => document.querySelector('input[type="datetime-local"]') as HTMLInputElement | null;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  navigation.router.push.mockReset();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [CONFIG] : []));
  backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [DAWN]));
  backend.onPath('/rest/v1/platform_config', (req) =>
    restRowsResponse(req, req.path.includes('eq.max_billable_wait_minutes') ? [{ value: 20 }] : []));
  backend.onPath('/rest/v1/rides', (req) =>
    req.method === 'POST'
      ? json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
  await backend.signIn(RIDER);
});
afterEach(() => { sessionStorage.clear(); });

describe('web /book, a ride for later', () => {
  beforeEach(async () => {
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
      dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
    }));
    await renderScreen(BookPage);
    const checkbox = await waitFor(() => {
      const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Programar viaje'));
      expect(label).toBeTruthy();
      return label!.querySelector('input')!;
    }, WAIT_MS);
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
    await press(checkbox);
  });

  /** The button that books the ride for later, once it has a price. */
  const bookButton = () => waitFor(() => {
    const button = getRequestButton();
    expect(isDisabled(button)).toBe(false);
    return button;
  }, WAIT_MS);

  it("sends the hour of Cuba, at that hour's price, and goes to the rides", async () => {
    expect(screenText()).toContain('Hora de Cuba');
    // Starts on an hour that can be booked, about an hour from now in Cuba.
    expect(field()!.value).toBe(OFFERED);

    await typeInto(field()!, `${DAY}T03:30`);
    await waitFor(() => expect(screenText()).toContain('2,000'), WAIT_MS);
    // TG-36: why it costs that, and what waiting would add, before booking.
    expect(fareReasonsOnScreen()).toEqual([
      'Se aplicó la tarifa mínima',
      'Precio de la franja de 03:00 a 04:00 (hora de Cuba)',
    ]);
    // A condition, apart from the price and its reasons.
    expect(fareWaitOnScreen()).toEqual([
      'Espera: 5 min gratis; después, 60 CUP por minuto (máximo 20)',
      'En un viaje programado, la espera cuenta desde la hora acordada',
    ]);
    await press(await bookButton());
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/rides'), WAIT_MS);

    expect(posted()).toHaveLength(1);
    const body = posted()[0]!.body as { scheduled_at: string; estimated_fare_cup: number };
    expect(scheduleToField(new Date(body.scheduled_at))).toBe(`${DAY}T03:30`);
    expect(body.estimated_fare_cup).toBe(2000);
  });

  it('the hour changed while the final price is asked: the old hour is never booked, the new one needs a confirm', async () => {
    await typeInto(field()!, `${DAY}T03:30`);
    await waitFor(() => expect(screenText()).toContain('2,000'), WAIT_MS);
    const button = await bookButton();
    // Hold the next price request (the final quote of the confirm).
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let hold = true;
    const before = backend.requests.length;
    backend.onPath('/rest/v1/pricing_rules', async (req) => {
      if (hold) { hold = false; await held; }
      return restRowsResponse(req, [DAWN]);
    });
    await press(button);
    await waitFor(() => expect(hold).toBe(false), WAIT_MS);
    expect(backend.requests.length).toBeGreaterThan(before);
    await typeInto(field()!, `${DAY}T10:30`);
    await act(async () => { release(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(posted()).toHaveLength(0);
    // The new hour books only from a new confirm, with its own price.
    await waitFor(() => expect(screenText()).toContain('1,250'), WAIT_MS);
    await press(await bookButton());
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    const body = posted()[0]!.body as { scheduled_at: string; estimated_fare_cup: number };
    expect(scheduleToField(new Date(body.scheduled_at))).toBe(`${DAY}T10:30`);
    expect(body.estimated_fare_cup).toBe(1250);
  });

  it('a discount computed on the price of the previous hour goes', async () => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', () =>
      json({ valid: true, promotion_id: '6f1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6f', code: 'DIEZ', type: 'percentage_discount', discount_amount: 125 }));
    await bookButton();
    await typeInto(getField('Ingresa tu código'), 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Quitar'), WAIT_MS);
    await typeInto(field()!, `${DAY}T03:30`);
    expect(() => getButton('Quitar')).toThrow();
  });

  // Codex, 0cdf9ebc7, R2: the first request was saved and its answer lost; without the code it is asked again.
  it('the ride of a first try whose answer was lost: the list is told which one it is', async () => {
    const saved: Record<string, unknown>[] = [];
    let lost = true;
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => json({
      valid: true, promotion_id: '55555555-5555-4555-8555-555555555555', code: 'DIEZ', type: 'percentage_discount', discount_amount: 125,
    }));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') saved.push({ ...(req.body as object), status: 'searching', created_at: new Date().toISOString() });
      if (lost) throw new TypeError('Failed to fetch');
      return req.path.includes('id=eq.') ? restRowsResponse(req, saved) : emptyRestResponse(req);
    });
    await typeInto(field()!, `${DAY}T10:30`);
    await bookButton();
    await typeInto(getField('Ingresa tu código'), 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(getRequestButton().textContent).toContain('1,125'), WAIT_MS);
    await press(await bookButton());
    await waitFor(() => expect(saved).toHaveLength(1), WAIT_MS);
    lost = false;
    await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
    await press(getButton('Quitar'));
    await press(await bookButton());
    const at = saved[0]!.scheduled_at as string;
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/rides?kept=${encodeURIComponent(at)}`), WAIT_MS);
    expect(saved).toHaveLength(1);
  });

  it('an hour too close, or none, is said and not sent', async () => {
    await typeInto(field()!, scheduleToField(new Date(Date.now() + 10 * 60_000)));
    await press(await bookButton());
    expect(screenText()).toContain('Programa el viaje con al menos 30 minutos');

    // Emptying the field must not book a ride for now.
    await typeInto(field()!, '');
    await press(await bookButton());
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(posted()).toHaveLength(0);
  });
});

// TG-90 B3: an hour for now and "for later" with the field emptied both have no hour, so the hour
// alone could not tell them apart. The request belongs to the switch and the field as they were.
describe('web /book, the switch changed while the final price is asked', () => {
  beforeEach(async () => {
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
      dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
    }));
    await renderScreen(BookPage);
  });
  const checkbox = () => waitFor(() => {
    const label = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Programar viaje'));
    expect(label).toBeTruthy();
    return label!.querySelector('input')!;
  }, WAIT_MS);
  /** Holds the next price request; returns its release. */
  const holdNextPrice = () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const state = { hold: true };
    backend.onPath('/rest/v1/pricing_rules', async (req) => {
      if (state.hold) { state.hold = false; await held; }
      return restRowsResponse(req, [DAWN]);
    });
    return { release: () => release(), asked: () => !state.hold };
  };

  it('a ride for now, then "Programar viaje" on and the hour emptied: nothing is booked', async () => {
    await checkbox();
    const now = await waitFor(() => {
      const b = getRequestButton();
      expect(isDisabled(b)).toBe(false);
      return b;
    }, WAIT_MS);
    const price = holdNextPrice();
    await press(now);
    await waitFor(() => expect(price.asked()).toBe(true), WAIT_MS);
    await press(await checkbox());
    await typeInto(field()!, '');
    await act(async () => { price.release(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(posted()).toHaveLength(0);
    expect(navigation.router.push).not.toHaveBeenCalled();
  });

  it('a ride for later, then the switch off: the hour is never booked as a ride for now', async () => {
    await press(await checkbox());
    await typeInto(field()!, `${DAY}T03:30`);
    await waitFor(() => expect(screenText()).toContain('2,000'), WAIT_MS);
    const later = await waitFor(() => {
      const b = getRequestButton();
      expect(isDisabled(b)).toBe(false);
      return b;
    }, WAIT_MS);
    const price = holdNextPrice();
    await press(later);
    await waitFor(() => expect(price.asked()).toBe(true), WAIT_MS);
    await press(await checkbox());
    await act(async () => { price.release(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(posted()).toHaveLength(0);
  });
});

describe('web /rides/[id], a ride waiting for its hour', () => {
  let ride: Record<string, unknown>;
  let readFails: boolean;
  const rpc = (name: string) => backend.requests.filter((r) => r.path.startsWith(`/rest/v1/rpc/${name}`));
  // The capability probe (TG-90 B2) asks with the nil UUID: it is not a cancel.
  const NIL = '00000000-0000-0000-0000-000000000000';
  const isProbe = (r: { body?: unknown }) => (r.body as { p_ride_id?: string } | undefined)?.p_ride_id === NIL;
  const cancels = () => [...rpc('cancel_scheduled_ride'), ...rpc('cancel_ride')].filter((r) => !isProbe(r)).map((r) => r.path.split('/').pop());
  const probes = () => rpc('cancel_scheduled_ride').filter(isProbe);
  // The question is a dialog on the page, not the browser's confirm().
  const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
  /** Taps «Cancelar viaje» and answers the question; `whileOpen` runs before the answer. */
  async function askToCancel(yes: boolean, whileOpen?: () => void) {
    await press(getButton('Cancelar viaje'));
    await waitFor(() => expect(question()).not.toBeNull());
    expect(question()!.textContent).toContain('¿Cancelar este viaje programado? Es gratis.');
    whileOpen?.();
    const [keep, cancel] = Array.from(question()!.querySelectorAll('button'));
    expect(document.activeElement).toBe(keep);
    await press(yes ? cancel! : keep!);
    expect(question()).toBeNull();
  }
  const accept = () => {
    ride = { ...ride, status: 'accepted', scheduled_notified: true, driver_id: '6c1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c60', accepted_at: new Date().toISOString() };
  };

  beforeEach(() => {
    readFails = false;
    ride = {
      id: RIDE_ID, customer_id: RIDER.id, driver_id: null, status: 'searching', is_scheduled: true, scheduled_notified: false,
      scheduled_at: '2026-12-12T01:30:00Z', ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
      pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', estimated_fare_cup: 2240, estimated_distance_m: 3200,
      estimated_duration_s: 900, discount_amount_cup: 0, created_at: '2026-12-10T12:00:00Z',
    };
    backend.onPath('/rest/v1/rides', (req) => (readFails ? json({ message: 'down' }, { status: 500 }) : restRowsResponse(req, [ride])));
    // What 00739 does: nothing once a driver has the ride.
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', (req) => {
      if (isProbe(req)) return json({ error: 'ride_not_found' });
      if (ride.status !== 'searching') return json({ error: 'ride_changed', status: ride.status });
      ride = { ...ride, status: 'canceled' };
      return json({ success: true, rating_penalized: false, is_grace: true, cancel_count_24h: 0 });
    });
  });

  async function open() {
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(screenText()).toContain('Viaje programado'), WAIT_MS);
  }
  /** Opens the detail and waits for the free cancel the server can keep. */
  async function openCancelable() {
    await open();
    await waitFor(() => expect(buttons()).toHaveLength(1), WAIT_MS);
  }
  const buttons = () => Array.from(document.querySelectorAll('button')).filter((b) => b.textContent === 'Cancelar viaje');
  const liveLink = () => document.querySelector(`a[href="/track/${RIDE_ID}"]`);

  it("says its hour in Cuba's time and cancels it", async () => {
    await openCancelable();
    expect(screenText()).toMatch(/9:30\sp\.\sm\., hora de Cuba/);
    await askToCancel(false);
    expect(cancels()).toHaveLength(0); // "No"

    await askToCancel(true);
    await waitFor(() => expect(screenText()).not.toContain('Viaje programado'), WAIT_MS);
    expect(cancels()).toEqual(['cancel_scheduled_ride']);
    expect(liveLink()).toBeNull();
  });

  it('the question goes away with the button when a driver takes the ride meanwhile', async () => {
    await openCancelable();
    await press(getButton('Cancelar viaje'));
    await waitFor(() => expect(question()).not.toBeNull());
    accept();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screenText()).toContain('Un conductor ya tomó tu viaje.'), WAIT_MS);
    expect(question()).toBeNull();
    expect(cancels()).toEqual([]);
  });

  it.each([
    ['the tab comes back', () => { document.dispatchEvent(new Event('visibilitychange')); }],
    ['the connection comes back', () => { window.dispatchEvent(new Event('online')); }],
  ])('left open while a driver takes it: once %s there is no free cancel, only the live page', async (_when, comeBack) => {
    await open();
    accept();
    await act(async () => { comeBack(); });
    await waitFor(() => expect(screenText()).toContain('Un conductor ya tomó tu viaje.'), WAIT_MS);
    expect(buttons()).toHaveLength(0);
    expect(liveLink()).not.toBeNull();
  });

  it('left open and in view, it reads the ride again every 30 seconds near its hour', async () => {
    const every = vi.spyOn(globalThis, 'setInterval');
    ride = { ...ride, scheduled_at: new Date(Date.now() + 60_000).toISOString() };
    await open();
    ride = { ...ride, scheduled_notified: true };
    const tick = every.mock.calls.filter(([, ms]) => ms === 30_000).at(-1)![0] as () => void;
    every.mockRestore();
    await act(async () => { tick(); });
    await waitFor(() => expect(screenText()).toContain('Ya estamos buscando conductor para tu viaje.'), WAIT_MS);
    expect(buttons()).toHaveLength(0);
  });

  it.each([['', false], [', even if the page cannot be read again', true]])(
    'a driver takes it while the question is open: nothing is canceled, and it says so%s', async (_also, down) => {
      await openCancelable();
      await askToCancel(true, () => { accept(); readFails = down; });
      await waitFor(() => expect(screenText()).toContain('No cancelamos nada: un conductor ya tomó tu viaje.'), WAIT_MS);
      expect(cancels()).toEqual(['cancel_scheduled_ride']);
      expect(ride.status).toBe('accepted');
      expect(buttons()).toHaveLength(0);
      expect(liveLink()).not.toBeNull();
    });

  it('a server without cancel_scheduled_ride: no free cancel offered from the first render, no blame on the connection', async () => {
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', () => json({
      code: 'PGRST202', details: null, hint: null,
      message: 'Could not find the function public.cancel_scheduled_ride(p_reason, p_ride_id) in the schema cache',
    }, { status: 404 }));
    await renderScreen(RideDetailPage);
    let seenButton = false;
    await waitFor(() => {
      seenButton ||= buttons().length > 0;
      expect(screenText()).toContain('Todavía no puedes cancelar este viaje desde aquí.');
    }, WAIT_MS);
    expect(seenButton).toBe(false);
    expect(buttons()).toHaveLength(0);
    expect(question()).toBeNull();
    expect(screenText()).not.toContain('Revisa tu conexión');
    expect(cancels()).toEqual([]);
    expect(probes().length).toBeGreaterThan(0);
  });

  it('until the server says it can cancel for free there is no button and no promise', async () => {
    let answer!: () => void;
    const held = new Promise<void>((r) => { answer = r; });
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', async (req) => {
      if (isProbe(req)) { await held; return json({ error: 'ride_not_found' }); }
      return json({ error: 'unexpected' });
    });
    await open();
    await waitFor(() => expect(probes().length).toBeGreaterThan(0), WAIT_MS);
    expect(buttons()).toHaveLength(0);
    expect(screenText()).not.toContain('Todavía no puedes cancelar');
    await act(async () => { answer(); });
    await waitFor(() => expect(buttons()).toHaveLength(1), WAIT_MS);
    expect(cancels()).toEqual([]);
  });

  it('refused because a driver took it, then released: a later read shows the free cancel again', async () => {
    await openCancelable();
    await askToCancel(true, accept);
    await waitFor(() => expect(screenText()).toContain('No cancelamos nada'), WAIT_MS);
    ride = { ...ride, status: 'searching', scheduled_notified: false, driver_id: null, accepted_at: null };
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(buttons()).toHaveLength(1), WAIT_MS);
    expect(screenText()).not.toContain('No cancelamos nada');
  });
});


describe('scheduled estimate and updated price wording (TG-90)', () => {
  it.each([
    [{ forecast_source: 'forecast', forecast_pop: 0.5, surge_multiplier: 1.7 }, 'Incluye recargo por lluvia: el pronóstico da 50 % de probabilidad.'],
    [{ forecast_source: 'forecast', forecast_pop: 0.4, surge_multiplier: 1, fare_if_rain_cup: 3400 }, 'Si llueve, puede subir hasta 3400 CUP.'],
    [{ forecast_source: 'none', surge_multiplier: 1 }, 'Todavía no hay pronóstico para esa hora. Este precio no incluye recargo por lluvia.'],
  ] as const)('shows the selected forecast note', async (fields, text) => {
    const estimate = { is_forecast: true, ...fields } as FareEstimate;
    await renderScreen(() => <ScheduleRideField scheduled value={scheduleToField(new Date(Date.now()+3*86400000))} onChange={() => undefined}
      estimate={estimate} formatPrice={cup => `${cup} CUP`} />);
    expect(screenText()).toContain("Es un precio estimado para esa hora. Puede cambiar con el clima y la tasa de cambio del momento; te avisamos si cambia mucho.");
    expect(screenText()).toContain(text);
  });
  it.each([
    [{ status: 'searching', scheduled_notified: false }, 'Precio estimado: 2,000 CUP'],
    [{ status: 'accepted', estimated_fare_cup: 3400, scheduled_repriced_fare_cup: 3400, scheduled_quoted_fare_cup: 2000, scheduled_price_rose: true }, 'Precio actualizado: 3,400 CUP (antes 2,000 CUP)'],
    // Support changed it to a cheaper vehicle after the price rose.
    [{ status: 'accepted', estimated_fare_cup: 1500, scheduled_repriced_fare_cup: 3400, scheduled_quoted_fare_cup: 2000, scheduled_price_rose: true }, 'Precio actualizado: 1,500 CUP (antes 2,000 CUP)'],
  ] as const)('the detail carries its payable price', async (fields, text) => {
    const ride = { id: RIDE_ID, is_scheduled: true, scheduled_at: new Date(Date.now()+86400000).toISOString(),
      payment_method: 'cash', estimated_fare_cup: 2000, discount_amount_cup: 0, ...fields } as Ride;
    await renderScreen(() => <ScheduledRideCard ride={ride} onRefresh={() => undefined} />);
    expect(screenText()).toContain(text);
    // This branch offers only Open ride, not cancellation.
    expect(screenText()).not.toContain('Puedes cancelar gratis hasta que empiece el viaje.');
  });
});


describe('scheduled free cancellation notice follows its action (TG-90)', () => {
  const repricedRide = (fare = 3400, live = false) => ({
    id: RIDE_ID, is_scheduled: true, status: 'searching', driver_id: null,
    scheduled_at: new Date(Date.now() + 86400000).toISOString(), scheduled_notified: live,
    payment_method: 'cash', estimated_fare_cup: fare, discount_amount_cup: 0,
    scheduled_repriced_fare_cup: 3400, scheduled_quoted_fare_cup: 2000, scheduled_price_rose: true,
  } as Ride);
  const notice = (fare: number) => fare > 2000
    ? 'El precio subió. Puedes cancelar gratis hasta que empiece el viaje.'
    : 'Puedes cancelar gratis hasta que empiece el viaje.';
  const cancelButtons = () => Array.from(document.querySelectorAll('[role="button"], button'))
    .filter(el => el.textContent === 'Cancelar viaje');

  it.each([3400, 1500])('waits for the server before promising a free cancel at %s, then keeps the margin', async (fare) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let probed = false;
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', async () => {
      probed = true;
      await held;
      return json({ error: 'ride_not_found' });
    });
    const ride = repricedRide(fare);
    try {
      await renderScreen(() => <ScheduledRideCard ride={ride} onRefresh={() => undefined} />);
      await waitFor(() => expect(probed).toBe(true));
      expect(cancelButtons()).toHaveLength(0);
      expect(screenText()).not.toContain('Puedes cancelar gratis hasta que empiece el viaje.');
    } finally {
      await act(async () => { release(); });
    }
    await waitFor(() => expect(cancelButtons()).toHaveLength(1));
    const note = getByText(notice(fare));
    expect(parseFloat(getComputedStyle(note).marginBottom)).toBeGreaterThanOrEqual(0.75);
  });

  it.each([
    [404, { code: 'PGRST202', message: 'Could not find the function public.cancel_scheduled_ride' }],
    [503, { message: 'unavailable' }],
  ])('does not promise free cancellation after the capability probe fails (%s)', async (status, body) => {
    let probed = false;
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', () => {
      probed = true;
      return json(body, { status });
    });
    const ride = repricedRide();
    await renderScreen(() => <ScheduledRideCard ride={ride} onRefresh={() => undefined} />);
    await waitFor(() => expect(probed).toBe(true));
    expect(cancelButtons()).toHaveLength(0);
    expect(screenText()).not.toContain('Puedes cancelar gratis hasta que empiece el viaje.');
  });

  it.each([3400, 1500])('offers only Open ride and no cancellation promise for a live fare %s', async (fare) => {
    const ride = repricedRide(fare, true);
    await renderScreen(() => <ScheduledRideCard ride={ride} onRefresh={() => undefined} />);
    expect(screenText()).toContain('Ver viaje');
    expect(screenText()).toContain('Precio actualizado:');
    expect(cancelButtons()).toHaveLength(0);
    expect(screenText()).not.toContain('Puedes cancelar gratis hasta que empiece el viaje.');
  });
});
