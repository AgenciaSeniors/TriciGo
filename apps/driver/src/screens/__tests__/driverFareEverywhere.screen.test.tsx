// ============================================================
// TG-36: the driver reads the same thing about a ride's money wherever it is shown: the offer, the
// end of the trip, the trip's detail and the PDF, for each ride of fareRides.ts (the receipt e-mail
// reads the same rides in supabase/functions/send-ride-receipt/index.fare.test.ts).
//
// Before: the end of the trip worked the commission out with the general rate, so a company ride
// said 15 % when the server charged 10 %, and it never said what was left. The offer said the fare
// without the passenger's discount: 2,000 CUP for a ride that pays 1,500.
// ============================================================
import { useEffect, type ComponentType } from 'react';
import { useColorScheme } from 'nativewind';
import * as Print from 'expo-print';
import type { Ride } from '@tricigo/types';
import { i18n } from '@tricigo/i18n';
import { DRIVER_FARE_WORDS, FARE_WORDS, driverRideUnit, generateReceiptHTML, sayDriverFare } from '@tricigo/utils';
import { rideService } from '@tricigo/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { serveFareRide, receiptRows } from '@tricigo/screen-test/fare-backend';
import { FARE_DRIVER_USER_ID, FARE_RIDES, PAID_FARE_RIDES, readCup, type FareRideCase } from '@tricigo/screen-test/fare-rides';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor } from './support/nativewindColors';
import { schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import TripDetailScreen from '../../../app/trip/[id]';
import TripsScreen from '../../../app/(tabs)/trips';
import EarningsScreen from '../../../app/(tabs)/earnings';
import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

let backend: FakeSupabase;
let current: FareRideCase;
const named = (name: string) => FARE_RIDES.find((c) => c.name === name)!;
/** An amount of the ride as the driver's trip screens say it (TG-102): in TriciCoin on a TriciCoin or company ride. */
const ofRide = (c: FareRideCase, cup: string) => (['tricicoin', 'corporate'].includes(c.ride.payment_method) ? cup.replace(/CUP$/, 'TriciCoin') : cup);

/** The amount next to a line's words, without its TriciCoin equivalent. Undefined when the line is not shown. */
function amountOf(label: string): number | undefined {
  let el: HTMLElement;
  try { el = getByText(label); } catch { return undefined; }
  const amount = el.parentElement!.children[1]?.textContent ?? '';
  return readCup(amount.replace(/ \(=.*$/, ''));
}

/** One of the three figures every trip screen shows (TG-109): the cash to collect, the commission, what stays. */
const figure = (name: 'cash' | 'commission' | 'net') =>
  document.querySelector<HTMLElement>(`[data-testid="driver-payment-${name}"]`)?.lastElementChild?.textContent ?? null;

/** What the driver read on this screen, checked against what the server recorded, and added up. */
function expectSameMoney(read: (label: string) => number | undefined, c: FareRideCase) {
  const driver = c.driver!;
  const wait = c.ride.wait_time_charge_cup;
  const lines = {
    trip: read('Tarifa del viaje'),
    wait: wait > 0 ? read(`Cargo por espera (${c.ride.wait_time_minutes} min)`) : 0,
    total: read('Tarifa total'),
    commission: read(driver.commission[0]),
    tip: driver.tip ? read('Propina') : 0,
    subsidy: driver.subsidyCup ? read('Subsidio de la promoción') : 0,
    keeps: read('Te quedas con'),
  };
  expect(lines).toEqual({
    trip: readCup(driver.fare) - wait,
    wait,
    total: readCup(driver.fare),
    commission: readCup(driver.commission[1]),
    tip: driver.tip ? readCup(driver.tip) : 0,
    subsidy: driver.subsidyCup,
    keeps: readCup(driver.keeps),
  });
  expect(lines.trip! + lines.wait!).toBe(lines.total);
  expect(lines.total! + lines.commission! + lines.tip! + lines.subsidy!).toBe(lines.keeps);
  if (!driver.tip) expect(read('Propina')).toBeUndefined();
  if (!driver.subsidyCup) expect(read('Subsidio de la promoción')).toBeUndefined();
}

function show(c: FareRideCase) {
  current = c;
  setSearchParams({ id: c.ride.id });
  useDriverRideStore.setState({ activeTrip: c.ride as unknown as Ride });
}

beforeEach(async () => {
  backend = installFakeSupabase();
  serveFareRide(backend, () => current);
  await backend.signIn({ id: FARE_DRIVER_USER_ID });
  useAuthStore.setState({ user: { id: FARE_DRIVER_USER_ID } } as never);
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: FARE_DRIVER_USER_ID } } as never);
});

afterEach(async () => {
  startPhone('light');
  if (i18n.language !== 'es') await i18n.changeLanguage('es');
});

describe("a charged ride's money, wherever the driver reads it (TG-36)", () => {
  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s', async (_, c) => {
    show(c);
    const detail = await renderScreen(TripDetailScreen);
    await waitFor(() => getByText('Te quedas con'));
    expectSameMoney(amountOf, c);
    const cash = (c.ride.payment_method === 'cash' ? c.ride.final_fare_cup : c.ride.payment_method === 'mixed' ? c.ride.cash_amount_cup : 0) ?? 0;
    // The figures of the close and of the detail are the ones of their lines and of the receipt.
    const expectFigures = () => {
      expect(readCup(figure('cash')!)).toBe(cash);
      expect(readCup(figure('commission')!)).toBe(-readCup(c.driver!.commission[1]));
      expect(readCup(figure('net')!)).toBe(readCup(c.driver!.keeps));
      expect(document.body.textContent).not.toContain('~');
    };
    expectFigures();
    await detail.unmount();

    await renderScreen(TripCompleteView);
    await waitFor(() => getByText('Te quedas con'));
    expectSameMoney(amountOf, c);
    expectFigures();
    // What the driver has to ask for in cash leads, and only when there is cash.
    expect(screenText().includes('COBRAS EN EFECTIVO')).toBe(cash > 0);
    const company = 'Lo paga la empresa. No cobres efectivo.';
    const wallet = 'Ya se pagó con TriciCoin. No cobres efectivo.';
    const said = [company, wallet].filter((text) => screenText().includes(text));
    expect(said).toEqual(c.ride.payment_method === 'corporate' ? [company] : c.ride.payment_method === 'tricicoin' ? [wallet] : []);

    await press(getButton('Descargar recibo'));
    const html = vi.mocked(Print.printToFileAsync).mock.calls.at(-1)![0]!.html!;
    const rows = Object.fromEntries(receiptRows(html));
    expectSameMoney((label) => (rows[label] ? readCup(rows[label]!) : undefined), c);
  });

  // The list and Ganancias left out what TriciGo pays for a promotion: 1,275 for a trip that leaves 1,700.
  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s: the list and Ganancias say what is left too', async (_, c) => {
    show(c);
    const keeps = c.driver!.keeps;
    const list = await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain(`${tr('trips_history.you_earned', { ns: 'driver' })}${ofRide(c, keeps)}`));
    const subsidy = `Subsidio de la promoción: +${ofRide(c, `${c.driver!.subsidyCup.toLocaleString('en-US')} CUP`)}`;
    if (c.driver!.subsidyCup) expect(screenText()).toContain(subsidy);
    else expect(screenText()).not.toContain('Subsidio');
    await list.unmount();
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(`${tr('earnings.breakdown_net', { ns: 'driver' })}${keeps}`));
  });

  // Codex R1-02: a fare of 800 with 120 of commission said 680, and the 170 TriciGo paid made it 850.
  it.each([
    // The list says the ride's currency; Ganancias adds up rides of every kind, in CUP.
    ['Mis viajes', TripsScreen, tr('trips_history.you_earned', { ns: 'driver' }), 'TriciCoin'],
    ['Ganancias', EarningsScreen, tr('earnings.breakdown_net', { ns: 'driver' }), 'CUP'],
  ] as const)('%s: a subsidy that could not be read gives no smaller amount, and can be asked again', async (_, Screen, label, unit) => {
    const promo = named('with a promotion, in TriciCoin');
    const paid = { estimated_fare_cup: 1000, final_fare_cup: 800, discount_amount_cup: 200, wallet_amount_cup: 800 };
    show({
      ...promo,
      ride: { ...promo.ride, ...paid },
      snapshots: promo.snapshots.map((s) => (s.snapshot_type === 'final' ? { ...s, total: 800, commission_amount: 120 } : s)),
    } as FareRideCase);
    let fails = true;
    backend.onPath('/rest/v1/ledger_transactions', () => (fails
      ? json({ code: '57014', message: 'timeout' }, { status: 500 })
      : json([{ idempotency_key: `promo_subsidy:${promo.ride.id}`, ledger_entries: [{ amount: 170 }] }])));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderScreen(Screen as ComponentType);
    await waitFor(() => expect(screenText()).toContain(tr('earnings.subsidy_unread', { ns: 'driver' })));
    expect(screenText()).toMatch(/Subsidio de la promoción:? ?No se pudo leer/);
    expect(screenText()).toContain(`${label}—`);
    expect(document.body.innerHTML).not.toMatch(/\b680\b/);

    fails = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain(`${label}850 ${unit}`));
    expect(screenText()).toContain(`+170 ${unit}`);
    expect(screenText()).not.toContain(tr('earnings.subsidy_unread', { ns: 'driver' }));
  });

  // A ride that ends with no cash to ask for said nothing, and the driver could ask for it.
  it.each([
    ['es', 'Lo paga la empresa. No cobres efectivo.', 'Ya se pagó con TriciCoin. No cobres efectivo.'],
    ['en', "The company pays for it. Don't collect cash.", "Already paid with TriciCoin. Don't collect cash."],
    ['pt', 'A empresa paga. Não cobre em dinheiro.', 'Já foi pago com TriciCoin. Não cobre em dinheiro.'],
  ] as const)('in %s, the end of the trip says when there is no cash to collect', async (language, company, wallet) => {
    await i18n.changeLanguage(language);
    for (const [name, text] of [['paid by a company with a lower commission', company], ['with a promotion, in TriciCoin', wallet]] as const) {
      show(named(name));
      const screen = await renderScreen(TripCompleteView);
      await waitFor(() => getByText(text));
      await screen.unmount();
    }
  });

  const mixedRide = named('mixed payment with a promotion and a tip');
  it.each([
    ['the wallet paid a mixed ride whole', { wallet_amount_cup: mixedRide.ride.final_fare_cup, cash_amount_cup: 0 }, true],
    // The two columns start at 0: until the charge writes them, nobody knows how much is cash.
    ['a mixed ride whose parts are not written yet', { wallet_amount_cup: 0, cash_amount_cup: 0 }, false],
    ['a TriciCoin ride the server has not charged yet', { payment_method: 'tricicoin', final_fare_cup: null, wallet_amount_cup: null, cash_amount_cup: null }, false],
  ] as const)('%s', async (_, over, says) => {
    show({ ...mixedRide, ride: { ...mixedRide.ride, ...over } } as FareRideCase);
    await renderScreen(TripCompleteView);
    await flush();
    expect(screenText().includes('Ya se pagó con TriciCoin. No cobres efectivo.')).toBe(says);
    // No cash is said while its amount is not known. On a ride not charged yet it is an estimate.
    expect(figure('cash')).toBe('payment_method' in over ? '~0 CUP' : says ? '0 CUP' : null);
  });

  it('Ganancias: a long label gives way to its amount instead of pushing it off the card', async () => {
    show(named('with a promotion, in TriciCoin'));
    await renderScreen(EarningsScreen);
    await waitFor(() => getByText('Subsidio de la promoción'));
    // jsdom has no layout. On a phone a text without flexShrink keeps its whole width: at 360 dp
    // this label and "No se pudo leer" did not fit side by side.
    expect(getComputedStyle(getByText('Subsidio de la promoción')).flexShrink).toBe('1');
  });

  it('a canceled ride: nothing was charged, and there is no commission', async () => {
    show(named('canceled before a driver took it'));
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('ride_charge.not_charged', { ns: 'common' })));
    expect(screenText()).not.toContain('Comisión');
    expect(screenText()).not.toContain('Te quedas con');
  });

  it.each(['en', 'pt'] as const)('in %s, with the words of the receipts', async (language) => {
    await i18n.changeLanguage(language);
    const c = named('stop, raise, promotion, waiting, weather and tip');
    show(c);
    const words = DRIVER_FARE_WORDS[language];
    const labels = [
      words.trip_fare, sayDriverFare(language, { word: 'wait_charge_minutes', vars: { min: c.ride.wait_time_minutes } }), words.total_fare,
      sayDriverFare(language, { word: 'platform_commission_pct', vars: { pct: 15 } }), words.tip, words.promo_subsidy, words.you_keep,
    ];
    for (const Screen of [TripDetailScreen, TripCompleteView]) {
      const screen = await renderScreen(Screen as ComponentType);
      await waitFor(() => getByText(words.you_keep));
      for (const label of labels) expect(amountOf(label), label).toBeDefined();
      for (const spanish of ['Tarifa del viaje', 'Propina', 'Te quedas', 'La comisión se descuenta']) expect(screenText()).not.toContain(spanish);
      await screen.unmount();
    }
    const html = generateReceiptHTML(await rideService.getReceiptData(c.ride.id, 'driver'), language);
    expect(receiptRows(html).map(([label]) => label)).toEqual(expect.arrayContaining(labels));
  });
});

describe('while the commission is not known', () => {
  const company = named('paid by a company with a lower commission');

  it('the end of the trip says the fare, and never a commission of its own', async () => {
    show(company);
    let fails = true;
    const snapshots = company.snapshots;
    backend.onPath('/rest/v1/ride_pricing_snapshots', () => (fails ? json({ code: '57014', message: 'timeout' }, { status: 500 }) : json(snapshots)));
    vi.useFakeTimers();
    try {
      await renderScreen(TripCompleteView);
      await flush();
      expect(amountOf('Tarifa total')).toBe(3800);
      expect(getByText('Comisión TriciGo').parentElement!.textContent).toBe('Comisión TriciGo—');
      expect(getByText('Te quedas con').parentElement!.textContent).toBe('Te quedas con—');
      expect(getByText('Reintentar')).toBeTruthy();
      expect(screenText()).not.toMatch(/15 ?%|570|3,?230/);
      fails = false;
      await vi.advanceTimersByTimeAsync(2_100);
      await flush();
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(amountOf('Te quedas con')).toBe(3400));
    expect(amountOf('Comisión plataforma (10%)')).toBe(-400);
    expect(screenText()).not.toContain('Cargando');
  });

  it('a tip that arrives later adds to what is left, without asking for the commission again', async () => {
    const c = named('early morning, in cash');
    show(c);
    await renderScreen(TripCompleteView);
    await waitFor(() => expect(amountOf('Te quedas con')).toBe(readCup(c.driver!.keeps)));
    const asked = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_pricing_snapshots')).length;
    const before = asked();
    useDriverRideStore.setState({ activeTrip: { ...c.ride, tip_amount: 200 } as unknown as Ride });
    await flush();
    expect(amountOf('Propina')).toBe(200);
    expect(amountOf('Te quedas con')).toBe(readCup(c.driver!.keeps) + 200);
    expect(asked()).toBe(before);
  });
});

describe('the offer says what the driver will charge', () => {
  const offer = (c: FareRideCase) => ({
    ...c.ride,
    status: 'searching', driver_id: null, final_fare_cup: null,
    pickup_location: { latitude: 23.1352, longitude: -82.3597 }, dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
    offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
  }) as unknown as Ride;
  it.each([
    ['early morning, in cash', '~2,460 CUP', '~369 CUP', '~2,091 CUP', null],
    // The passenger pays 1,500 of the 2,000 and the platform makes up the driver's part of the 500: 425,
    // so 1,500 − 225 + 425 = 1,700.
    ['with a promotion, in TriciCoin', '~0 CUP', '~225 TriciCoin', '~1,700 TriciCoin', '~425 TriciCoin'],
    // Nobody makes up the shared-ride discount: the driver finds other passengers.
    ['shared ride', '~1,738 CUP', '~261 CUP', '~1,477 CUP', null],
  ])('%s: %s in cash', async (name, cash, commission, net, covered) => {
    const c = named(name);
    current = c;
    await renderScreen(IncomingRideCard, { ride: offer(c), onAccept: () => {}, driverCustomRateCup: null, serviceConfig: null });
    await waitFor(() => expect([figure('cash'), figure('commission'), figure('net')]).toEqual([cash, commission, net]));
    if (covered) expect(screenText()).toContain(tr('home.offer_discount_covered', { ns: 'driver', amount: covered }));
    else expect(screenText()).not.toContain('paga TriciGo');
  });
});

describe('the fare can be read in any theme', () => {
  // app/_layout.tsx gives NativeWind the scheme of the theme store.
  function inScheme(scheme: 'light' | 'dark', Screen: ComponentType) {
    return function App() {
      const { setColorScheme } = useColorScheme();
      useEffect(() => { setColorScheme(scheme); }, [setColorScheme]);
      return <Screen />;
    };
  }

  it.each([
    ['light', 'the trip detail', TripDetailScreen, '#ffffff'],
    ['dark', 'the trip detail', TripDetailScreen, '#ffffff'],
    ['light', 'the end of the trip', TripCompleteView, '#18203A'],
    ['dark', 'the end of the trip', TripCompleteView, '#18203A'],
  ] as const)('%s, %s: every line at 4.5:1 or more', async (scheme, _, Screen, card) => {
    startPhone(scheme);
    show(named('stop, raise, promotion, waiting, weather and tip'));
    const { container } = await renderScreen(inScheme(scheme, Screen as ComponentType));
    await waitFor(() => getByText('Te quedas con'));
    await flush();
    expect(schemes().nativewind).toBe(scheme);
    const nw = await compileNativewind(allClasses(container));
    const texts = ['Tarifa del viaje', 'Cargo por espera (7 min)', 'Tarifa total', 'Comisión plataforma (15%)', 'Propina', 'Subsidio de la promoción', 'Te quedas con'];
    for (const label of texts) {
      for (const el of [...getByText(label).parentElement!.children]) {
        const bg = backgroundBehind(el, nw, scheme, parseColor(card)!);
        const ink = textColor(el, nw, scheme)!;
        const fg = over(ink.color, bg);
        expect(contrast(fg, bg), `${el.textContent}: ${hex(fg)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

it('the two breakdowns call the wait and the tip the same', () => {
  for (const language of ['es', 'en', 'pt'] as const) {
    expect(DRIVER_FARE_WORDS[language].wait_charge_minutes).toBe(FARE_WORDS[language].wait_minutes);
    expect(DRIVER_FARE_WORDS[language].trip_fare).toBe(FARE_WORDS[language].trip);
    expect(DRIVER_FARE_WORDS[language].tip).toBe(FARE_WORDS[language].tip);
  }
});
