// TG-480, from the Android emulator with the phone's text at 200 %: in the booking sheet
// «Mensajería» read «Mensajer» and «ía», because «Según vehículo» shares its row.
// jsdom does not lay out, so this checks the styles that decide it on the real sheet. The room
// itself was measured with Yoga, the engine that lays out the app (see the pull request).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { AccessibilityInfo, Dimensions, Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, isDisabled, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import en from '@tricigo/i18n/locales/en/rider.json';
import es from '@tricigo/i18n/locales/es/rider.json';
import pt from '@tricigo/i18n/locales/pt/rider.json';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';
import { fakeKeyboard, KEYBOARD_HEIGHT, NAVIGATION_BAR } from '@tricigo/screen-test/android-keyboard';
import { installFakeLayout } from '@tricigo/screen-test/layout';
import { layOut } from './mapStandIn';
import { setThemeMode } from '@/stores/theme.store';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
const online = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => online.value }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const PLACE = {
  id: 1, name: 'Hotel Nacional', display_name: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado',
  latitude: 23.1375, longitude: -82.3964, category: 'landmark', tricigo_category: 'landmark', distance_m: null,
};
const VEHICLES = ['Triciclo', 'Moto', 'Auto', 'Confort', 'Mensajería'];

it.each(['light', 'dark'] as const)('%s: a promo notice and an error leave the handle below the addresses', async (theme) => {
  setThemeMode(theme);
  try {
    await openSheet(2, 320);
    await waitFor(() => getButton(/^Solicitar viaje /));
    await act(async () => {
      const store = useRideStore.getState();
      store.choosePromoCode('BIENVENIDA', 'link');
      store.failPromoAutoCheck(useRideStore.getState().promoEntry.id);
      store.setError('Test request refusal');
    });
    await waitFor(() => expect(document.querySelector('[data-testid="promo-check-failed-line"]')).not.toBeNull());
    const sheet = document.querySelector<HTMLElement>('[data-testid="booking-sheet"]')!;
    const footer = document.querySelector<HTMLElement>('[data-testid="booking-sheet-footer"]')!;
    const list = document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
    await layOut(sheet.parentElement, { width: 320, height: 640 });
    await layOut(document.querySelector('[data-testid="address-bar"]'), { width: 296, y: 36, height: 204 });
    await layOut(footer, { width: 288, height: 264 });
    const maximum = parseFloat(sheet.style.maxHeight);
    expect(maximum).toBeLessThanOrEqual(356);
    expect(24 + 264 + parseFloat(sheet.style.paddingBottom) + parseFloat(list.style.minHeight)).toBeLessThanOrEqual(maximum);
    expect(footer.textContent).toContain('Test request refusal');
    expect(footer.contains(document.querySelector('[data-testid="promo-check-failed-line"]'))).toBe(false);
    expect(list.contains(footer)).toBe(false);
  } finally { setThemeMode('light'); }
}, 30_000);

it('long addresses and an answer of many lines share the screen: the button is on it and both scroll', async () => {
  await openSheet(2, 320);
  await waitFor(() => getButton(/^Solicitar viaje /));
  await act(async () => { useRideStore.getState().setError('Test request refusal'); });
  const sheet = document.querySelector<HTMLElement>('[data-testid="booking-sheet"]')!;
  const list = document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
  const bar = document.querySelector<HTMLElement>('[data-testid="address-bar"]')!;
  await layOut(sheet.parentElement, { width: 320, height: 640 });
  await layOut(document.querySelector('[data-testid="booking-sheet-footer"]'), { width: 288, height: 264 });
  // The rows ask for 392: they get what is left over the button and some of the list, and scroll.
  const rows = document.querySelector<HTMLElement>('[data-testid="address-rows"]')!;
  const height = parseFloat(rows.style.maxHeight);
  const top = parseFloat(bar.style.top);
  expect(rows.contains(getButton('Agregar parada'))).toBe(true);
  await layOut(bar, { width: 296, y: top, height });
  const fixed = 24 + 264 + parseFloat(sheet.style.paddingBottom);
  const maximum = parseFloat(sheet.style.maxHeight);
  expect(maximum).toBeGreaterThanOrEqual(fixed + parseFloat(list.style.minHeight));
  expect(parseFloat(list.style.minHeight)).toBeGreaterThan(0);
  expect(top + height + maximum).toBeLessThanOrEqual(640);
  // Before the rows are measured again the button is not lost either.
  await layOut(bar, { width: 296, y: 8, height: 392 });
  expect(parseFloat(sheet.style.maxHeight)).toBeGreaterThanOrEqual(fixed);
}, 30_000);

it('with normal text the addresses are not in a list of their own', async () => {
  await openSheet(1, 360);
  expect(document.querySelector('[data-testid="address-rows"]')).toBeNull();
}, 30_000);

// At 320 and 200 % its four lines left 59 of list, and a vehicle is 144 high (Android).
it.each([[1.3, false], [2, true]] as const)('the notice of a code with no answer at scale %s scrolls with the list: %s', async (scale, scrolls) => {
  await openSheet(scale, 320);
  await waitFor(() => getButton(/^Solicitar viaje /));
  await act(async () => {
    useRideStore.getState().choosePromoCode('BIENVENIDA', 'link');
    useRideStore.getState().failPromoAutoCheck(useRideStore.getState().promoEntry.id);
  });
  const notice = await waitFor(() => { const line = document.querySelector('[data-testid="promo-check-failed-line"]'); if (!line) throw new Error('not yet'); return line; });
  expect(document.querySelectorAll('[data-testid="promo-check-failed-line"]')).toHaveLength(1);
  expect(document.querySelector('[data-testid="booking-sheet-list"]')!.contains(notice)).toBe(scrolls);
  expect(document.querySelector('[data-testid="booking-sheet-footer"]')!.contains(notice)).toBe(!scrolls);
}, 30_000);

it('keeps both lines of the request above the Android keyboard by shrinking the list', async () => {
  installFakeLayout();
  const keyboard = fakeKeyboard();
  try {
    await openSheet(2, 320);
    await waitFor(() => getButton(/^Solicitar viaje /));
    await press(getByText(es.ride.promo_code));
    const field = getField(es.ride.enter_code);
    const sheet = document.querySelector<HTMLElement>('[data-testid="booking-sheet"]')!;
    const footer = document.querySelector<HTMLElement>('[data-testid="booking-sheet-footer"]')!;
    const list = document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
    await layOut(sheet.parentElement, { width: 320, height: 640 });
    await layOut(document.querySelector('[data-testid="address-bar"]'), { width: 296, y: 36, height: 204 });
    await layOut(footer, { width: 288, height: 180 });
    await keyboard.open(field);
    expect(parseFloat(sheet.style.bottom)).toBe(KEYBOARD_HEIGHT + NAVIGATION_BAR);
    expect(24 + 180 + parseFloat(sheet.style.paddingBottom) + parseFloat(list.style.minHeight)).toBeLessThanOrEqual(parseFloat(sheet.style.maxHeight));
    const button = document.querySelector<HTMLElement>('[data-testid="booking-request-button"]')!;
    expect(button.style.flexShrink).toBe('0');
    expect(button.closest<HTMLElement>('[role="button"]')!.style.flexShrink).toBe('0');
    expect(footer.contains(document.querySelector('[data-testid="booking-request-price"]'))).toBe(true);
  } finally { keyboard.restore(); }
}, 30_000);

it.each([1, 2])('the payment options keep TriciCoin whole with font scale %s', async (scale) => {
  await openSheet(scale, scale === 1 ? 360 : 320);
  const option = getButton('TriciCoin');
  const row = option.parentElement!;
  if (scale === 2) {
    expect(row.style.flexWrap).toBe('wrap');
    // The width they ask for is the basis itself. `flex: 1` (basis 0) with a minimum wraps the same here, but on the
    // phone Yoga made each one twice as high as the row counted, and they covered the promo code and the fare.
    for (const method of ['Efectivo', 'TriciCoin', 'Mixto']) {
      const { flexGrow, flexShrink, flexBasis, maxWidth } = getComputedStyle(getButton(method));
      expect(parseFloat(flexBasis), method).toBeGreaterThanOrEqual(168);
      expect([flexGrow, flexShrink, maxWidth], method).toEqual(['1', '0', '100%']);
    }
  } else {
    expect(getComputedStyle(option).flexGrow).toBe('1');
    expect(option.style.minWidth).toBe('');
    expect(row.style.flexWrap).not.toBe('wrap');
  }
}, 30_000);

/** Points of a name per letter at the normal size, with the widest letters of both phones («Motorcycle», 77 in 10). */
const LETTER = 7.7;

/** What the server says of the sport motorbike: null leaves its row out. */
let moto: { status: string; waiting: boolean } | null;
/** The TriciCoin balance: null, no wallet yet. */
let balance: number | null;

beforeEach(async () => {
  online.value = true;
  moto = null;
  balance = null;
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/wallet_accounts', (req) => balance === null ? emptyRestResponse(req) : restRowsResponse(req, [{ balance, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null }]));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json(moto));
  backend.onPath('/rest/v1/rpc/search_pois_smart', (req) => json(JSON.stringify(req.body).includes(PLACE.name) ? [PLACE] : []));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
    json(['moto', 'triciclo', 'auto', 'confort'].map((vehicle_type) => ({
      vehicle_type, max_weight_kg: 300, max_length_cm: 200, max_width_cm: 150, max_height_cm: 150,
      accepted_categories: ['comida', 'documentos', 'fragil', 'paquete_grande', 'paquete_pequeno'], available_count: 5,
    }))));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    return restRowsResponse(req, [{
      id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1,
      min_fare_cup: 1250, max_passengers: slug === 'triciclo_basico' ? 4 : null,
    }]);
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false, trackingRideSlots: false });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => vi.restoreAllMocks());

/** The booking sheet with the prices, on a phone 360 points wide with this font size setting. */
async function openSheet(fontScale: number, width = 360) {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 800, scale: 2, fontScale });
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText(PLACE.name));
  await waitFor(() => getByText('Según vehículo'));
  await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
}

it('at 320 points and 200 percent text puts the request name above its price without shrinking', async () => {
  await openSheet(2, 320);
  const fill = document.querySelector<HTMLElement>('[data-testid="booking-request-button"]')!;
  expect(fill.style.flexDirection).toBe('column');
  for (const id of ['booking-request-label', 'booking-request-price']) {
    const text = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
    expect(text).not.toBeNull();
    expect(parseFloat(getComputedStyle(text).fontSize)).toBeGreaterThanOrEqual(12);
    expect(getComputedStyle(text).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(text).textOverflow).not.toBe('ellipsis');
  }
}, 30_000);

it('at 360 points with normal text the name and the price of the request stay in one line', async () => {
  await openSheet(1);
  expect(document.querySelector<HTMLElement>('[data-testid="booking-request-button"]')!.style.flexDirection).toBe('row');
}, 30_000);

// "1,989 CU": beside «Tarifa estimada», the price left the box at 320 points with text at 200 %.
it('puts the price of the fare box below its name when both do not fit', async () => {
  await openSheet(2, 320);
  const row = await waitFor(() => document.querySelector<HTMLElement>('[data-testid="fare-box-price"]')!);
  const amounts = row.lastElementChild as HTMLElement;
  expect(row.firstElementChild!.textContent).toBe(es.ride.estimated_fare);
  expect(amounts.textContent).toMatch(/CUP$/);
  expect(row.style.flexWrap).toBe('wrap');
  // A crossed-out price and the one to pay can need a line each.
  expect(amounts.style.flexWrap).toBe('wrap');
  expect(amounts.style.maxWidth).toBe('100%');
}, 30_000);

it('scrolls the offline notice and promo code with the cards, keeping room for a whole card', async () => {
  online.value = false;
  await openSheet(2, 320);
  await press(getByText(es.ride.promo_code));
  const field = getField(es.ride.enter_code);
  await typeInto(field, 'TESTCODE');
  const list = document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
  const footer = document.querySelector<HTMLElement>('[data-testid="booking-sheet-footer"]')!;
  const offline = getByText(es.ride.request_offline);
  expect(list.contains(field)).toBe(true);
  expect(list.contains(offline)).toBe(true);
  expect(footer.contains(offline)).toBe(false);
  expect(parseFloat(list.style.minHeight)).toBeGreaterThanOrEqual(144);
  expect(footer.contains(document.querySelector('[data-testid="booking-request-button"]'))).toBe(true);
  expect(isDisabled(document.querySelector('[data-testid="booking-request-button"]')!.closest('[role="button"]') as HTMLElement)).toBe(true);
}, 30_000);

it.each([1, 1.3])('keeps the offline notice in the fixed footer with font scale %s', async (scale) => {
  online.value = false;
  await openSheet(scale, 320);
  const list = document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
  const footer = document.querySelector<HTMLElement>('[data-testid="booking-sheet-footer"]')!;
  const offline = getByText(es.ride.request_offline);
  expect(footer.contains(offline)).toBe(true);
  expect(list.contains(offline)).toBe(false);
}, 30_000);

it('keeps the answer to a request beside the button at 200 percent, with the passive balance notice scrolled away', async () => {
  await openSheet(2, 320);
  await press(getButton('TriciCoin'));
  await waitFor(() => getByText(es.ride.wallet_short_msg));
  const list = document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
  const footer = document.querySelector<HTMLElement>('[data-testid="booking-sheet-footer"]')!;
  const notice = document.querySelector('[data-testid="booking-sheet-notice"]')!;
  expect(list.contains(notice)).toBe(true);
  expect(footer.textContent).not.toContain(es.ride.wallet_short_msg);
  list.scrollTop = 300;

  await press(await waitFor(() => getButton(/^Solicitar viaje /)));
  await waitFor(() => expect(useRideStore.getState().error).toBe(es.ride.wallet_short_msg));
  expect(footer.textContent).toContain(es.ride.wallet_short_msg);
  expect(footer.contains(document.querySelector('[data-testid="booking-request-button"]'))).toBe(true);
  expect(list.contains(notice)).toBe(true);
  expect(list.scrollTop).toBe(300);
}, 30_000);

// With large text every notice goes in the list, so the sheet took any booking for a short one:
// VoiceOver said there was not enough balance with cash chosen, and stayed quiet when it was true.
describe('VoiceOver at 200 percent: a short balance is said when it is true', () => {
  const real = Platform.OS;
  const said = () => vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls.filter(([words]) => words === es.ride.wallet_short_msg);
  const list = () => document.querySelector<HTMLElement>('[data-testid="booking-sheet-list"]')!;
  const notice = () => document.querySelector('[data-testid="booking-sheet-notice"]');
  beforeEach(() => {
    vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mockClear();
    (Platform as { OS: string }).OS = 'ios';
  });
  afterEach(() => { (Platform as { OS: string }).OS = real; });

  it('says nothing with cash', async () => {
    await openSheet(2, 320);
    expect(useRideStore.getState().draft.paymentMethod).toBe('cash');
    expect(notice()).toBeNull();
    expect(said()).toHaveLength(0);
  }, 30_000);

  it('says nothing with a balance that covers the ride', async () => {
    balance = 5000;
    await openSheet(2, 320);
    list().scrollTop = 300;
    await press(getButton('TriciCoin'));
    await waitFor(() => getButton(/^Solicitar viaje .*TriciCoin/));
    expect(notice()).toBeNull();
    expect(said()).toHaveLength(0);
    expect(list().scrollTop).toBe(300);
  }, 30_000);

  it('says a real one once and brings it into view, and again only if it comes back', async () => {
    await openSheet(2, 320);
    list().scrollTop = 300;
    await press(getButton('TriciCoin'));
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(said()).toHaveLength(1);
    expect(list().scrollTop).toBe(0);
    list().scrollTop = 300;
    await act(async () => { useRideStore.setState({ promoCode: 'A1' }); });
    expect(said()).toHaveLength(1);
    expect(list().scrollTop).toBe(300);

    await press(getButton(es.ride.wallet_short_pay_cash));
    await waitFor(() => expect(notice()).toBeNull());
    expect(said()).toHaveLength(1);
    await press(getButton('TriciCoin'));
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(said()).toHaveLength(2);
  }, 30_000);
});

/** The row of a vehicle, and the part of it that holds the name. */
function rowOf(vehicle: string) {
  const name = getByText(vehicle);
  const row = name.closest('[role="button"]') as HTMLElement;
  return { row: getComputedStyle(row), name: getComputedStyle(name.parentElement as HTMLElement) };
}

it.each([1.15, 1.3, 2])('with text at %s every vehicle keeps room for a whole word of its name, and the price can go under it', async (scale) => {
  await openSheet(scale);
  for (const vehicle of VEHICLES) {
    const { row, name } = rowOf(vehicle);
    expect(row.flexWrap, vehicle).toBe('wrap');
    // Alone in its line, the price stays on the right.
    expect(row.justifyContent, vehicle).toBe('flex-end');
    expect(parseFloat(name.minWidth), vehicle).toBeGreaterThanOrEqual(10 * LETTER * scale);
  }
}, 30_000);

it('past 200 % the names do not grow any more, and neither does their room', async () => {
  await openSheet(3.1);
  expect(parseFloat(rowOf('Mensajería').name.minWidth)).toBe(160);
}, 30_000);

it('at the normal size the rows are as they were', async () => {
  await openSheet(1);
  for (const vehicle of VEHICLES) {
    const { row, name } = rowOf(vehicle);
    expect(row.flexWrap, vehicle).not.toBe('wrap');
    expect(row.justifyContent, vehicle).not.toBe('flex-end');
    expect(['', '0px', 'auto'], vehicle).toContain(name.minWidth);
  }
}, 30_000);

// The four vehicles of a delivery are in the same sheet: in one line, each has 68 points inside and
// «Triciclo» needs 73 at 200 %. Two to a line, each has 146 («Motorcycle», 121).
it.each([[1, '0'], [1.15, '40%'], [2, '40%']])('with text at %s each vehicle of a delivery asks for %s of its line', async (scale, basis) => {
  await openSheet(scale);
  await press(getByText('Mensajería').closest('[role="button"]') as HTMLElement);
  await waitFor(() => getByText('Vehículo de envío'));
  for (const vehicle of ['Moto', 'Triciclo', 'Auto', 'Confort']) {
    const chip = await waitFor(() => getButton(vehicle));
    expect(parseFloat(getComputedStyle(chip).flexBasis), vehicle).toBe(parseFloat(basis));
  }
}, 30_000);

// For a company or a scheduled ride the locked row says a whole sentence beside the name, at any
// text size: it left the name 5 points of 360, one letter to a line.
it.each([1, 2])('the locked Moto Deportiva of a scheduled ride keeps room for its name, and its lock, with text at %s', async (scale) => {
  moto = { status: 'available', waiting: false };
  await openSheet(scale);
  await waitFor(() => getByText('Moto Deportiva'));
  await act(async () => useRideStore.getState().setScheduledAt(new Date(Date.now() + 2 * 3600_000)));
  await waitFor(() => getByText('No disponible para viajes de empresa o programados'));
  const { row, name } = rowOf('Moto Deportiva');
  expect(row.flexWrap).toBe('wrap');
  expect(row.justifyContent).toBe('flex-end');
  // «Deportiva», with the widest letters of both phones.
  expect(parseFloat(name.minWidth)).toBeGreaterThanOrEqual(9 * LETTER * scale);
  // The rows beside it are the ones of their text size.
  expect(rowOf('Moto').row.flexWrap === 'wrap').toBe(scale > 1);
  // And it is still locked: a tap would leave who chose an Auto with a Moto, at another price.
  await press(getByText('Auto').closest('[role="button"]') as HTMLElement);
  const locked = getByText('Moto Deportiva').closest('[role="button"]') as HTMLElement;
  expect(isDisabled(locked)).toBe(true);
  await press(locked);
  expect(useRideStore.getState().draft.serviceType).toBe('auto_standard');
}, 30_000);

// TG-476: the details of an address were a button inside the button of the address, and on an iPhone
// VoiceOver never reaches what is inside another button.
it('the address and its details are two buttons for a screen reader', async () => {
  await openSheet(1);
  const button = (label: RegExp) => Array.from(document.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => label.test(b.getAttribute('aria-label') ?? ''))!;
  const address = button(/^Destino: Hotel Nacional/);
  const details = button(/^Detalles del destino/);
  for (const one of [address, details]) expect(one.parentElement!.closest('[role="button"]')).toBeNull();
  expect(button(/^Recogida: ./)).toBeTruthy();
  expect(button(/^Detalles de recogida/)).toBeTruthy();
  await press(details);
  await waitFor(() => getButton('Guardar'));
  await press(getButton('Guardar'));
  await press(button(/^Destino: Hotel Nacional/));
  await waitFor(() => getByText('Lugares populares'));
}, 30_000);

it('no vehicle has a word longer than that room in any language', () => {
  for (const { service_type } of [es, en, pt]) {
    for (const slug of ['triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria'] as const) {
      for (const word of service_type[slug].split(' ')) expect(word.length, word).toBeLessThanOrEqual(10);
    }
  }
});
