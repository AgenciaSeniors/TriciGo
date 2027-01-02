// ============================================================
// A ride for later, in the rider app (TG-86).
//
// From the booking sheet the rider turns on "Programar viaje", picks the day and
// the hour on Cuba's clock, reads the price of that hour and books. The ride goes
// to "Viajes", not to the search. From its detail it can be canceled.
//
// Real below the screens, over a fake HTTP backend. Only the map and the system's
// date dialog are replaced. The phone is in Madrid: its zone must not matter.
// ============================================================

import { ScheduledRideCard } from '@/components/ScheduledRideCard';
import type { FareEstimate, Ride } from '@tricigo/types';
import { act, useReducer } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Dimensions, Platform } from 'react-native';
// @ts-expect-error react-native-web ships no types; its Alert is the one the web build runs.
import { Alert as WebAlert } from 'react-native-web';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { asScreenText, getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { calendarDays, dialogOpenings, dismissPicker, openPicker, pickWallClock } from '@tricigo/screen-test/datetimepicker';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { fareReasonsOnScreen, fareWaitOnScreen } from '@tricigo/screen-test/fare-backend';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import { formatScheduledAt, scheduleFromField, scheduleToField } from '@tricigo/utils';
import { ScheduleRideRow } from '@/components/ScheduleRideRow';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { colors } from '@tricigo/theme';
import { contrast } from './colour';
import HomeScreen from '../../../app/(tabs)/index';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// Every hour costs 1,250 CUP, except from 3 to 4 in the morning: 2,000.
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', service_type: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DAWN = { ...CONFIG, id: '22222222-2222-4222-8222-222222222223', min_fare_cup: 2000, per_wait_minute_rate_cup: 60, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };

/** The phone tells a view its size (onLayout). react-native-web makes one observer for the whole file. */
let tellSize: (el: Element) => void;
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: Array<{ target: Element }>) => void) { tellSize = (target) => callback([{ target }]); }
    observe() { /* The test says when. */ }
    unobserve() { /* Nothing to stop. */ }
    disconnect() { /* Nothing to stop. */ }
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

let backend: FakeSupabase;
let flagOn: boolean;

const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));

beforeEach(async () => {
  flagOn = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: flagOn }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [CONFIG] : []));
  backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [DAWN]));
  backend.onPath('/rest/v1/platform_config', (req) =>
    restRowsResponse(req, req.path.includes('eq.max_billable_wait_minutes') ? [{ value: 20 }] : []));
  backend.onPath('/rest/v1/rides', (req) =>
    req.method === 'POST'
      ? json({ ...(req.body as object), id: RIDE_ID, is_scheduled: true, scheduled_notified: false, created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openBookingSheet() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  // The price of now: whichever band the test runs in.
  return waitFor(() => getButton(/^Solicitar viaje Triciclo · [\d,]+ CUP/));
}

const toggle = () => document.querySelector('[role="switch"][aria-label="Programar viaje"]') as HTMLElement | null;

/** Three days from now, on Cuba's calendar: YYYY-MM-DD. */
const DAY = scheduleToField(new Date(Date.now() + 3 * 86_400_000)).slice(0, 10);
const [year, month, day] = DAY.split('-').map(Number) as [number, number, number];

async function chooseThreeInTheMorning() {
  await waitFor(() => expect(toggle()).not.toBeNull());
  await press(toggle()!);
  await press(getButton(/^Día:/));
  expect(openPicker().mode).toBe('date');
  await pickWallClock(year, month, day, 12, 0);
  await press(getButton(/^Hora:/));
  expect(openPicker().mode).toBe('time');
  // TG-90 R1: the dialog shows Cuba's wall clock in UTC, never in the phone's zone (Madrid here).
  expect(openPicker().timeZoneName).toBe('UTC');
  await pickWallClock(year, month, day, 3, 30);
}

describe('rider app, "Programar viaje"', () => {
  it("books for the chosen hour of Cuba, at that hour's price, and goes to Viajes", async () => {
    await openBookingSheet();
    await chooseThreeInTheMorning();
    expect(screenText()).toContain('Hora de Cuba');
    expect(screenText()).toMatch(/3:30\sa\.\sm\./);

    const book = await waitFor(() => getButton('Programar Triciclo · aprox. 2,000 CUP'));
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
    await press(book);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/(tabs)/rides'));

    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]!.body).toMatchObject({
      scheduled_at: scheduleFromField(`${DAY}T03:30`)!.toISOString(),
      estimated_fare_cup: 2000,
    });
    // Nobody is being searched yet.
    expect(useRideStore.getState().flowStep).toBe('idle');
    expect(useRideStore.getState().activeRide).toBeNull();
    expect(useRideStore.getState().draft.scheduledAt).toBeNull();
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text1: 'Viaje programado' }));
  }, 30000);

  // The fare box leaves and comes back with every new price: under it, the day and the hour moved
  // while the rider was tapping them, and the tap fell on the switch (TG-90, seen on the emulator).
  it('the schedule is above the fare box, so a new price never moves it', async () => {
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    const fare = await waitFor(() => getByText('Tarifa estimada'));
    expect(toggle()!.compareDocumentPosition(fare) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }, 30000);

  // The emulator (P19): each new price still moved "Método de pago". Nothing over it depends on the
  // price now, and what does keeps its place and its size while the price is on its way.
  const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const room = (id: string) => ['minWidth', 'minHeight'].map((side) => getComputedStyle(byTestId(id)!)[side as 'minWidth']);
  /** jsdom has no layout: what a price fills has a size here, and the test says when the phone tells it. */
  function withSizes(): () => Promise<void> {
    const size = { width: 0, height: 0 };
    const offset = (side: 'width' | 'height') => function (this: HTMLElement) {
      const id = this.dataset.testid ?? '';
      return id === 'fare-box' ? { width: 328, height: 143 }[side] : id === 'share-text' ? { width: 240, height: 52 }[side] : id.startsWith('price-') ? { width: 91, height: 41 }[side] : size[side];
    };
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(offset('width'));
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(offset('height'));
    onTestFinished(() => { vi.restoreAllMocks(); });
    return async () => {
      await act(async () => { for (const id of ['fare-box', 'price-triciclo_basico', 'share-text']) tellSize(byTestId(id)!); });
      // react-native-web answers each measure in a timer of its own, and one asks for the next.
      await act(async () => { for (let turn = 0; turn < 8; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
  }
  /** The next price does not answer until the test says so. */
  function slowPrice(): () => Promise<void> {
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/pricing_rules', async (req) => { await slow; return restRowsResponse(req, [DAWN]); });
    return () => act(async () => answer());
  }

  it('a new price moves nothing over "Método de pago", and what is under it keeps its place', async () => {
    const tellSizes = withSizes();
    const sharing = () => document.querySelector('[role="switch"][aria-label="Compartir viaje"]');
    // What is drawn over "Método de pago" from the schedule on, in order.
    const overPayment = () => {
      const row = toggle()!.parentElement!;
      const payment = getByText('Método de pago');
      const list = Array.from(row.parentElement!.children);
      return list.slice(list.indexOf(row) + 1, list.indexOf(payment)).map((el) => el.textContent);
    };
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(getButton('Mixto'));
    await press(toggle()!);
    await waitFor(() => getButton(/^Programar Triciclo · aprox. /));
    const fare = () => getByText('Tarifa estimada');
    expect(getByText('Método de pago').compareDocumentPosition(fare()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sharing()).not.toBeNull();
    const before = overPayment();
    await tellSizes();

    // The price of the new hour takes a while.
    const answer = slowPrice();
    await press(getButton(/^Hora:/));
    await pickWallClock(year, month, day, 3, 30);
    await waitFor(() => getButton('Calculando...'));
    expect(byTestId('fare-box')!.textContent).toBe('Tarifa estimadaCalculando...');
    expect(room('fare-box')).toEqual(['328px', '143px']);
    expect(room('price-triciclo_basico')).toEqual(['91px', '41px']);
    expect(room('share-text')).toEqual(['240px', '52px']);
    expect(overPayment()).toEqual(before);
    // They need a price, and stay while it comes. No amount is left, not even a zero, but the balance.
    expect(sharing()).not.toBeNull();
    expect(screenText()).toMatch(/Billetera: \d+%/);
    expect(screenText().replace(/Saldo: [\d,]+ TriciCoin/g, '')).not.toMatch(/\d (CUP|TriciCoin)/);

    await answer();
    await waitFor(() => getButton(/^Programar Triciclo · aprox. 2,000 CUP/));
    expect(byTestId('fare-box')!.textContent).toContain('2,000 CUP');
    expect(room('fare-box')).not.toContain('143px');
    expect(overPayment()).toEqual(before);
  }, 30000);

  // The search panel takes the place of the sheet: what was drawn there is drawn again after it.
  it('the place is kept too for the price of another point, chosen on the search panel', async () => {
    const tellSizes = withSizes();
    await openBookingSheet();
    await tellSizes();
    const answer = slowPrice();
    await press(getByText(/^Hotel Nacional, /));
    await waitFor(() => getByText('Lugares populares'));
    expect(byTestId('fare-box')).toBeNull();
    await press(getByText('Parque Central'));
    await waitFor(() => getButton('Calculando...'));
    expect(room('fare-box')).toEqual(['328px', '143px']);
    expect(room('price-triciclo_basico')).toEqual(['91px', '41px']);
    expect(room('share-text')).toEqual(['240px', '52px']);
    await answer();
    await waitFor(() => getButton(/^Solicitar viaje Triciclo · /));
    expect(room('fare-box')).not.toContain('143px');
  }, 30000);

  it('the split of a mixed payment is readable in the dark theme', async () => {
    const theme = themeStore.getState().mode;
    setThemeMode('dark');
    try {
      await openBookingSheet();
      await press(getButton('Mixto'));
      // The secondary text of the dark theme (dark:text-neutral-400), on the box it is in.
      const box = getByText(/^Billetera: /).parentElement!.parentElement!;
      expect(contrast(colors.neutral[400], getComputedStyle(box).backgroundColor)).toBeGreaterThanOrEqual(4.5);
    } finally {
      setThemeMode(theme);
    }
  }, 30000);

  it('what the rider changes while the price is on its way is what the ride is booked with', async () => {
    const sharing = () => document.querySelector<HTMLElement>('[role="switch"][aria-label="Compartir viaje"]')!;
    const amounts = () => screenText().replace(/Saldo: [\d,]+ TriciCoin/g, '').match(/[\d,]+ (CUP|TriciCoin)/g) ?? [];
    /** The "+" of the control with this label. */
    const plus = (text: string | RegExp) => {
      let block: HTMLElement = getByText(text);
      while (!/\+/.test(block.textContent ?? '')) block = block.parentElement!;
      const sign = Array.from(block.querySelectorAll<HTMLElement>('*')).find((el) => el.children.length === 0 && el.textContent === '+')!;
      return sign.closest<HTMLElement>('[tabindex]')!;
    };
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ id: 'w1', user_id: RIDER.id, account_type: 'customer_cash', balance: 50000, held_balance: 0, currency: 'CUP', is_active: true }]));
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(getButton('Mixto'));
    await press(toggle()!);
    await waitFor(() => getButton(/^Programar Triciclo · aprox. /));
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/pricing_rules', async (req) => { await slow; return restRowsResponse(req, [DAWN]); });
    await press(getButton(/^Hora:/));
    await pickWallClock(year, month, day, 3, 30);
    await waitFor(() => getButton('Calculando...'));

    await press(sharing());
    await press(plus('¿Cuántos van contigo?'));
    await press(plus(/^Billetera: /));
    expect(amounts()).toEqual([]);
    expect(isDisabled(getButton('Calculando...'))).toBe(true);
    await press(getButton('Calculando...'));
    expect(inserts()).toHaveLength(0);

    await act(async () => answer());
    // 2,000 less 14 % for the two free seats, 60 % of it from the wallet.
    const book = await waitFor(() => getButton(/^Programar Triciclo · aprox. 1,720 CUP/));
    expect(screenText()).toContain('1,032 CUP billetera + 688 CUP efectivo');
    await press(book);
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ estimated_fare_cup: 2000, shared_ride: true, shared_ride_seats_occupied: 2, payment_method: 'mixed', wallet_ratio: 0.6 });
  }, 30000);

  it('an hour that is too close is said on the sheet and never sent', async () => {
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(toggle()!);
    const near = scheduleToField(new Date(Date.now() + 5 * 60_000));
    const [d, h] = near.split('T') as [string, string];
    const [y, mo, da] = d.split('-').map(Number) as [number, number, number];
    const [hh, mm] = h.split(':').map(Number) as [number, number];
    await press(getButton(/^Día:/));
    await pickWallClock(y, mo, da, 12, 0);
    await press(getButton(/^Hora:/));
    await pickWallClock(y, mo, da, hh, mm);
    expect(screenText()).toContain('Programa el viaje con al menos 30 minutos');

    await press(await waitFor(() => getButton(/^Programar Triciclo · aprox. [\d,]+ CUP/)));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: 'Revisa la hora del viaje' })));
    expect(inserts()).toHaveLength(0);
  }, 30000);

  it('closing the dialog keeps the hour, and turning it off asks for a ride now', async () => {
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(toggle()!);
    const before = useRideStore.getState().draft.scheduledAt;
    await press(getButton(/^Hora:/));
    await dismissPicker();
    expect(useRideStore.getState().draft.scheduledAt).toEqual(before);
    expect(() => openPicker()).toThrow();

    await press(toggle()!);
    await press(await waitFor(() => getButton(/^Solicitar viaje Triciclo · [\d,]+ CUP/)));
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect((inserts()[0]!.body as { scheduled_at?: string | null }).scheduled_at ?? null).toBeNull();
  }, 30000);
});

// Android opens the dialog again, on the saved hour, when its `onChange` changes: the day a rider
// had tapped went back by itself before "Aceptar" (TG-90, seen on the emulator).
describe('rider app, the sheet is drawn again while the dialog is open', () => {
  it.each([['date', /^Día:/], ['time', /^Hora:/]] as const)('the %s dialog is not opened again', async (mode, field) => {
    const every = vi.spyOn(globalThis, 'setInterval');
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(toggle()!);
    await press(getButton(field));
    expect(openPicker().mode).toBe(mode);
    const saved = scheduleToField(useRideStore.getState().draft.scheduledAt!);

    // The vehicles nearby are read every 15 seconds, and each answer draws the sheet again.
    const read = every.mock.calls.filter(([, ms]) => ms === 15_000).at(-1)![0] as () => Promise<void>;
    every.mockRestore();
    const opened = dialogOpenings();
    const reads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/find_nearby_vehicles')).length;
    const before = reads();
    await act(async () => { await read(); });
    await act(async () => { await read(); });
    expect(reads()).toBe(before + 2);
    expect(dialogOpenings()).toBe(opened);

    await pickWallClock(year, month, day, 12, 0);
    // The calendar chooses only the day: the hour stays.
    const hour = mode === 'date' ? saved.slice(11) : '12:00';
    expect(useRideStore.getState().draft.scheduledAt).toEqual(scheduleFromField(`${DAY}T${hour}`));
    expect(() => openPicker()).toThrow();
  }, 30000);

  it('a choice goes to the onChange of the last drawing', async () => {
    const chosen = vi.fn();
    const value = scheduleFromField(`${DAY}T09:00`);
    await renderScreen(() => {
      const [drawing, draw] = useReducer((n: number) => n + 1, 1);
      return (
        <>
          <ScheduleRideRow value={value} onChange={(at) => chosen(drawing, at)} />
          <button onClick={draw}>otra vez</button>
        </>
      );
    });
    await press(getButton(/^Hora:/));
    const opened = dialogOpenings();
    await press(getButton('otra vez'));
    await pickWallClock(year, month, day, 12, 0);
    expect(dialogOpenings()).toBe(opened);
    expect(chosen).toHaveBeenCalledExactlyOnceWith(2, scheduleFromField(`${DAY}T12:00`));
  });
});

// Seen on the emulator at 1:11 a. m. of the 19th in Cuba: the calendar offered the 18th (TG-90).
describe('rider app, the days the calendar offers', () => {
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = 'Europe/Madrid';
  });

  it.each(['America/Havana', 'UTC', 'Europe/Madrid', 'Pacific/Auckland'])('from today to seven days from now in Cuba, with the phone in %s', async (zone) => {
    process.env.TZ = zone;
    vi.useFakeTimers({ now: new Date('2026-12-19T05:11:00Z'), toFake: ['Date'] });
    const chosen = vi.fn();
    await renderScreen(ScheduleRideRow, { value: scheduleFromField('2026-12-20T09:30'), onChange: chosen });
    await press(getButton(/^Día:/));
    expect(calendarDays()).toEqual({ first: '2026-12-19', last: '2026-12-26' });

    await pickWallClock(2026, 12, 23, 12, 0);
    expect(chosen).toHaveBeenCalledExactlyOnceWith(scheduleFromField('2026-12-23T09:30'));
  });
});

// At 320 and 200 % the hour was cut on the right: «1:50 a. m».
it.each([[360, 1, 'row'], [320, 2, 'column']] as const)('rider app, the day and the hour at width %s and scale %s', async (width, fontScale, direction) => {
  const sized = vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 640, scale: 2, fontScale });
  try {
    await renderScreen(ScheduleRideRow, { value: scheduleFromField('2026-12-20T09:30'), onChange: vi.fn() });
    const hour = getButton(/^Hora:/);
    expect(getComputedStyle(hour.parentElement!).flexDirection).toBe(direction);
    expect(getComputedStyle(hour).width === '100%').toBe(direction === 'column');
  } finally {
    sized.mockRestore();
  }
});

// Seen on an iPhone 17 on 2027-01-02: the day said "Tue" and the hour "Jan 5 at 8:00 PM". In English an
// iPhone writes "at" between the two, where this machine puts a comma.
describe('rider app, the day and the hour in each language', () => {
  const format = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format')!;
  beforeEach(() => {
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
      ...format,
      get(this: Intl.DateTimeFormat) {
        const write = format.get!.call(this) as (at?: Date | number) => string;
        return this.resolvedOptions().locale.startsWith('en') ? (at?: Date | number) => write(at).replace(/, (?=\d{1,2}:\d{2})/, ' at ') : write;
      },
    });
  });
  afterEach(async () => {
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', format);
    await act(async () => { await i18n.changeLanguage('es'); });
  });

  it.each([['es', 'mar, 5 ene', '8:00 p. m.'], ['en', 'Tue, Jan 5', '8:00 PM'], ['pt', 'ter., 5 de jan.', '8:00 PM']])('%s', async (language, day, hour) => {
    const value = scheduleFromField('2027-01-05T20:00')!;
    await i18n.changeLanguage(language);
    if (language === 'en') expect(asScreenText(formatScheduledAt(value, language))).toBe('Tue, Jan 5 at 8:00 PM');
    await renderScreen(ScheduleRideRow, { value, onChange: vi.fn() });
    getButton(`${i18n.t('common:schedule.day')}: ${day}`);
    getButton(`${i18n.t('common:schedule.hour')}: ${hour}`);
  });
});

describe('rider app, the detail of a scheduled ride', () => {
  const ride = {
    id: RIDE_ID, customer_id: RIDER.id, driver_id: null, status: 'searching', is_scheduled: true, scheduled_notified: false,
    scheduled_at: scheduleFromField(`${DAY}T20:30`)!.toISOString(), ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', estimated_fare_cup: 2240, discount_amount_cup: 0,
    estimated_distance_m: 3200, estimated_duration_s: 1920, created_at: new Date().toISOString(),
  };

  let row: Record<string, unknown>;
  // The capability probe (TG-90 B2) asks with the nil UUID: it is not a cancel.
  const NIL = '00000000-0000-0000-0000-000000000000';
  const isProbe = (r: { body?: unknown }) => (r.body as { p_ride_id?: string } | undefined)?.p_ride_id === NIL;
  const cancels = () => backend.requests.filter((r) => /^\/rest\/v1\/rpc\/cancel_/.test(r.path) && !isProbe(r)).map((r) => r.path.split('/').pop());
  const probes = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/cancel_scheduled_ride') && isProbe(r));
  const accept = () => { row = { ...row, status: 'accepted', scheduled_notified: true, driver_id: '44444444-4444-4444-8444-444444444444' }; };
  const freeCancel = () => Array.from(document.querySelectorAll('[role="button"], button')).filter((b) => b.textContent === 'Cancelar viaje');

  beforeEach(() => {
    row = ride;
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row]));
    // What 00739 does: nothing once a driver has the ride.
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', (req) => {
      if (isProbe(req)) return json({ error: 'ride_not_found' });
      if (row.status !== 'searching') return json({ error: 'ride_changed', status: row.status });
      row = { ...row, status: 'canceled' };
      return json({ success: true, rating_penalized: false, is_grace: true, cancel_count_24h: 0 });
    });
    setSearchParams({ id: RIDE_ID });
  });

  /** Opens the detail and waits for the free cancel the server can keep. */
  async function openDetail() {
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Viaje programado'));
    await waitFor(() => expect(freeCancel()).toHaveLength(1));
  }

  async function confirmCancel() {
    await press(getButton('Cancelar viaje'));
    const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2]!;
    return () => act(async () => { buttons.find((b) => b.style === 'destructive')!.onPress!(); });
  }

  it("says its hour in Cuba's time and cancels it", async () => {
    await openDetail();
    expect(screenText()).toMatch(/8:30\sp\.\sm\., hora de Cuba/);

    await (await confirmCancel())();
    await waitFor(() => expect(screenText()).not.toContain('Viaje programado'));
    expect(cancels()).toEqual(['cancel_scheduled_ride']);
  }, 30000);

  it('left open while a driver takes it: on return there is no free cancel, only the active ride', async () => {
    await openDetail();
    accept();
    await act(async () => { refocusScreens(); });
    await waitFor(() => getByText('Un conductor ya tomó tu viaje.'));
    expect(freeCancel()).toHaveLength(0);
    await press(getButton('Ver viaje'));
    expect(router.push).toHaveBeenCalledWith('/(tabs)');
  }, 30000);

  it('left open and in view, it reads the ride again every 30 seconds near its hour', async () => {
    const every = vi.spyOn(globalThis, 'setInterval');
    row = { ...ride, scheduled_at: new Date(Date.now() + 60_000).toISOString() };
    await openDetail();
    row = { ...row, scheduled_notified: true };
    const tick = every.mock.calls.filter(([, ms]) => ms === 30_000).at(-1)![0] as () => void;
    every.mockRestore();
    await act(async () => { tick(); });
    await waitFor(() => getByText('Ya estamos buscando conductor para tu viaje.'));
    expect(freeCancel()).toHaveLength(0);
  }, 30000);

  it('a driver takes it while the question is open: nothing is canceled, and it says so', async () => {
    await openDetail();
    const yes = await confirmCancel();
    accept();
    await yes();
    await waitFor(() => expect(screenText()).toContain('No cancelamos nada: un conductor ya tomó tu viaje.'));
    expect(cancels()).toEqual(['cancel_scheduled_ride']);
    expect(row.status).toBe('accepted');
    expect(freeCancel()).toHaveLength(0);
    expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ text1: 'Viaje cancelado' }));
  }, 30000);

  it('a server without cancel_scheduled_ride: no free cancel that cannot work, no blame on the connection', async () => {
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', () => json({
      code: 'PGRST202', details: null, hint: null,
      message: 'Could not find the function public.cancel_scheduled_ride(p_reason, p_ride_id) in the schema cache',
    }, { status: 404 }));
    await renderScreen(RideDetailScreen);
    let seenButton = false;
    await waitFor(() => {
      seenButton ||= freeCancel().length > 0;
      expect(screenText()).toContain('Todavía no puedes cancelar este viaje desde aquí.');
    });
    expect(seenButton).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screenText()).not.toContain('Revisa tu conexión');
    expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(cancels()).toEqual([]);
    expect(probes().length).toBeGreaterThan(0);
    expect(freeCancel()).toHaveLength(0);
  }, 30000);

  it('until the server says it can cancel for free there is no button and no promise', async () => {
    let answer!: () => void;
    const held = new Promise<void>((r) => { answer = r; });
    backend.onPath('/rest/v1/rpc/cancel_scheduled_ride', async (req) => {
      if (isProbe(req)) { await held; return json({ error: 'ride_not_found' }); }
      return json({ error: 'unexpected' });
    });
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Viaje programado'));
    await waitFor(() => expect(probes().length).toBeGreaterThan(0));
    expect(freeCancel()).toHaveLength(0);
    expect(screenText()).not.toContain('Todavía no puedes cancelar');
    await act(async () => { answer(); });
    await waitFor(() => expect(freeCancel()).toHaveLength(1));
    expect(cancels()).toEqual([]);
  }, 30000);

  it('refused because a driver took it, then released: a later read shows the free cancel again', async () => {
    await openDetail();
    const yes = await confirmCancel();
    accept();
    await yes();
    await waitFor(() => expect(screenText()).toContain('No cancelamos nada'));
    // The driver gives it back before its search opens: it waits for its time again.
    row = { ...ride };
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(freeCancel()).toHaveLength(1));
    expect(screenText()).not.toContain('No cancelamos nada');
  }, 30000);

  describe('in the web build (react-native-web: Alert.alert does nothing)', () => {
    const os = Platform.OS;
    let confirm: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      (Platform as { OS: string }).OS = 'web';
      vi.mocked(Alert.alert).mockImplementation(WebAlert.alert);
      confirm = vi.fn();
      vi.stubGlobal('confirm', confirm);
    });
    afterEach(() => {
      (Platform as { OS: string }).OS = os;
      vi.mocked(Alert.alert).mockReset();
      vi.unstubAllGlobals();
    });

    it('confirming cancels once', async () => {
      confirm.mockReturnValue(true);
      await openDetail();
      await press(getButton('Cancelar viaje'));
      await waitFor(() => expect(cancels()).toEqual(['cancel_scheduled_ride']));
      expect(confirm).toHaveBeenCalledWith('¿Cancelar este viaje programado? Es gratis.');
    }, 30000);

    it('dismissing cancels nothing', async () => {
      confirm.mockReturnValue(false);
      await openDetail();
      await press(getButton('Cancelar viaje'));
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(cancels()).toEqual([]);
    }, 30000);
  });
});

describe('TG-395 schedule and seat controls during repricing', () => {
  const sharing = () => document.querySelector<HTMLElement>('[role="switch"][aria-label="Compartir viaje"]');
  // The box is there also while the price is asked again (TG-90): only the amount goes.
  const fareBox = () => document.querySelector('[data-testid="fare-box"]')!.textContent;
  const priced = () => waitFor(() => expect(fareBox()).toMatch(/CUP/));
  async function start(shared: boolean) {
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(toggle()!);
    await waitFor(() => expect(sharing()).not.toBeNull());
    if (shared) await press(sharing()!);
    await act(async () => { useRideStore.getState().setPassengerCount(2); });
    await priced();
  }

  function checkOrder(nested: boolean) {
    const ordinary = 'Pasajeros';
    const shared = '¿Cuántos van contigo?';
    const seats = getByText(nested ? shared : ordinary);
    expect(screenText()).not.toContain(nested ? ordinary : shared);
    for (const control of [toggle()!, getButton(/^Día:/), getButton(/^Hora:/)]) {
      expect.soft(control.compareDocumentPosition(seats) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  }

  async function pickDate(y = year, m = month, d = day) {
    await press(getButton(/^Día:/));
    await pickWallClock(y, m, d, 12, 0);
  }

  it.each([true, false])('keeps day and time ahead of both selectors, sharing %s', async (shared) => {
    await start(shared);
    checkOrder(shared);
    let release!: () => void;
    const held = new Promise<void>(done => { release = done; });
    let blocked = false;
    backend.onPath('/rest/v1/service_type_configs', async req => {
      if (!req.path.includes('slug=eq.triciclo_basico')) return restRowsResponse(req, []);
      blocked = true;
      await held;
      return restRowsResponse(req, [CONFIG]);
    });
    try {
      await pickDate();
      await waitFor(() => expect(blocked).toBe(true));
      expect(fareBox()).toBe('Tarifa estimadaCalculando...');
      expect(queryAllButtons(/^Programar Triciclo/)).toHaveLength(0);
      // The same seat control: another one in its place moved what is under it.
      checkOrder(shared);
    } finally {
      await act(async () => { release(); });
    }
    await priced();
    checkOrder(shared);
    const draft = useRideStore.getState().draft;
    expect(scheduleToField(draft.scheduledAt!).slice(0, 10)).toBe(DAY);
    expect(draft.passengerCount).toBe(2);
    expect(draft.shareRide).toBe(shared);
    expect(inserts()).toHaveLength(0);
  }, 30000);

  it('ignores the first fare when another day wins and keeps the order on a service change', async () => {
    await start(true);
    let release!: () => void;
    const held = new Promise<void>(done => { release = done; });
    let reads = 0;
    backend.onPath('/rest/v1/service_type_configs', async req => {
      if (!req.path.includes('slug=eq.triciclo_basico')) return restRowsResponse(req, []);
      if (++reads === 1) await held;
      return restRowsResponse(req, [CONFIG]);
    });
    const later = scheduleToField(new Date(Date.now() + 4 * 86_400_000)).slice(0, 10);
    const [y, m, d] = later.split('-').map(Number) as [number, number, number];
    try {
      await pickDate();
      await waitFor(() => expect(reads).toBe(1));
      await pickDate(y, m, d);
      await priced();
      checkOrder(true);
    } finally {
      await act(async () => { release(); });
    }
    expect(scheduleToField(useRideStore.getState().draft.scheduledAt!).slice(0, 10)).toBe(later);
    await act(async () => { useRideStore.getState().setServiceType('auto_standard'); });
    checkOrder(false);
    expect(inserts()).toHaveLength(0);
  }, 30000);

  it('keeps the schedule ahead of passengers after a failure and retry', async () => {
    await start(true);
    await press(getButton('Mixto'));
    let fail = true;
    backend.onPath('/rest/v1/service_type_configs', req => {
      if (!req.path.includes('slug=eq.triciclo_basico')) return restRowsResponse(req, []);
      return fail ? json({ message: 'unavailable' }, { status: 400 }) : restRowsResponse(req, [CONFIG]);
    });
    await pickDate();
    const retry = await waitFor(() => getButton('Reintentar'));
    expect(fareBox()).toBe('Tarifa estimada—');
    // Nothing is on its way: no line says that it is.
    expect(screenText()).not.toContain('Calculando');
    checkOrder(true);
    fail = false;
    await press(retry);
    await priced();
    checkOrder(true);
    expect(inserts()).toHaveLength(0);
  }, 30000);
});

// Last: useFeatureFlag keeps the value it read for 5 minutes.
describe('rider app, with scheduled_rides_enabled off', () => {
  it('the booking sheet has no "Programar viaje"', async () => {
    flagOn = false;
    const now = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + 10 * 60_000);
    try {
      await openBookingSheet();
      await waitFor(() => expect(backend.requests.some((r) => r.path.includes('key=eq.scheduled_rides_enabled'))).toBe(true));
      await waitFor(() => expect(toggle()).toBeNull());
      expect(getByText('Pasajeros')).toBeDefined();
    } finally {
      clock.mockRestore();
    }
  }, 30000);
});


describe('scheduled request keeps its action and price (TG-90)', () => {
  it.each([[320, 1], [320, 2], [360, 2], [360, 1]])('uses the shared button at width %s, font scale %s', async (width, fontScale) => {
    const size = vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 800, scale: 2, fontScale });
    onTestFinished(() => size.mockRestore());
    await openBookingSheet();
    await act(async () => { useRideStore.getState().setScheduledAt(new Date(Date.now() + 2 * 3600_000)); });
    await waitFor(() => getButton(/^Programar Triciclo · aprox\. [\d,]+ CUP/));
    const action = document.querySelector<HTMLElement>('[data-testid="booking-request-label"]')!;
    const price = document.querySelector<HTMLElement>('[data-testid="booking-request-price"]')!;
    expect(action.textContent).toBe('Programar Triciclo');
    expect(price.textContent).toMatch(/^aprox\. [\d,]+ CUP$/);
    const layout = getComputedStyle(document.querySelector('[data-testid="booking-request-button"]')!);
    expect(layout.flexDirection).toBe(width === 360 && fontScale === 1 ? 'row' : 'column');
    expect(inserts()).toHaveLength(0);
  }, 30000);
});

describe('scheduled estimate and updated price wording (TG-90)', () => {
  it.each([
    [{ forecast_source: 'forecast', forecast_pop: 0.5, surge_multiplier: 1.7 }, 'Incluye recargo por lluvia: el pronóstico da 50 % de probabilidad.'],
    [{ forecast_source: 'forecast', forecast_pop: 0.4, surge_multiplier: 1, fare_if_rain_cup: 3400 }, 'Si llueve, puede subir hasta 3400 CUP.'],
    [{ forecast_source: 'none', surge_multiplier: 1 }, 'Todavía no hay pronóstico para esa hora. Este precio no incluye recargo por lluvia.'],
  ] as const)('shows the selected forecast note', async (fields, text) => {
    const estimate = { is_forecast: true, ...fields } as FareEstimate;
    await renderScreen(() => <ScheduleRideRow value={new Date(Date.now()+3*86400000)} onChange={() => undefined}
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
  beforeEach(() => { vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 800, scale: 2, fontScale: 2 }); });
  afterEach(() => vi.restoreAllMocks());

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
    expect(parseFloat(getComputedStyle(note).marginBottom)).toBeGreaterThanOrEqual(12);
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
