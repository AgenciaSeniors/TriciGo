// ============================================================
// TG-486: the rider chooses who pays, themselves or the company they work for.
//
// The choice was lost in the redesign of 12 April 2026 (7457c3067): the sheet read the companies and
// showed none. It is money: a ride the rider pays must never be charged to a company, nor the other
// way round, and why a company would not pay is read before asking.
//
// The home, the store, useRide and createRide run for real, against a fake backend. Only the map is
// replaced.
// ============================================================

import { act } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { cubaTimeZone } from '@tricigo/utils/date';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const PROMO = '44444444-4444-4444-8444-444444444444';
const CHANGED = 'Cambiaste quién paga el viaje. Revisa y confirma de nuevo.';
const PAID_BY_ME = 'Solicitar viaje Triciclo · 1,250 CUP';
const NO_LIMITS = {
  status: 'approved', created_by: '99999999-9999-4999-8999-999999999999', per_ride_cap_trc: 0, monthly_budget_trc: 0, current_month_spent: 0,
  allowed_service_types: [] as string[], allowed_hours_start: null as string | null, allowed_hours_end: null as string | null,
};
type Company = typeof NO_LIMITS & { id: string; name: string };
const PRICES: Record<string, number> = { triciclo_basico: 1250, moto_standard: 900, auto_standard: 1900, auto_confort: 2500 };

let backend: FakeSupabase;
/** What the server has: the companies the rider works for. */
let companies: Company[];
/** The server's answer to the INSERT of a ride a company pays. */
let refusal: { message: string; details: string } | null;

const company = (name: string, limits: Partial<Company> = {}): Company =>
  ({ ...NO_LIMITS, id: `55555555-5555-4555-8555-55555555555${companies.length + 1}`, name, ...limits });
const inserts = (): FakeRequest[] => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const store = () => useRideStore.getState();
const payerLine = () => document.querySelector('[data-testid="payer-line"]')?.textContent ?? null;
const reason = () => document.querySelector('[data-testid="payer-problem"]')?.textContent ?? null;
const requestButton = () => getButton(/^(Solicitar|Programar)/);
const chosen = (name: string) => getButton(name).querySelector('[data-icon]')!.getAttribute('data-icon') === 'Ionicons:radio-button-on';
/** "Solicitar". A second tap within a second of the first is the same one. */
let lastAsk = 0;
const ask = async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, Math.max(0, lastAsk + 1050 - Date.now()))); });
  lastAsk = Date.now();
  await press(requestButton());
};

beforeEach(async () => {
  companies = [];
  refusal = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json({ code: '42501', message: 'not an admin of the company' }, { status: 403 }));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([{
    vehicle_type: 'moto', max_weight_kg: 20, max_length_cm: 60, max_width_cm: 40, max_height_cm: 40, accepted_categories: ['paquete_pequeno'], available_count: 1,
  }]));
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) =>
    json({ valid: true, promotion_id: PROMO, code: (req.body as { p_code: string }).p_code, type: 'percentage', discount_amount: 125 }));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug && PRICES[slug] ? [{
      id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: PRICES[slug], max_passengers: 4,
    }] : []);
  });
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, req.path.includes('corporate_accounts')
    ? companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c }))
    : companies.filter((c) => req.path.includes(c.id)).map(() => ({ role: 'employee' }))));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, companies.filter((c) => req.path.includes(c.id))));
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    if (refusal && (req.body as { corporate_account_id?: string }).corporate_account_id) return json({ code: 'P0001', hint: null, ...refusal }, { status: 400 });
    return json({ ...(req.body as object), id: `33333333-3333-4333-8333-33333333333${inserts().length}`, created_at: new Date().toISOString() }, { status: 201 });
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.setState({ guestRidesEnabled: false, trackingRideSlots: false, corporatePilotIds: [], defaultPaymentMethod: 'cash' });
  store().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(async () => { await i18n.changeLanguage('es'); });

const book = async () => {
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton(PAID_BY_ME));
};
const open = async () => { await renderScreen(HomeScreen); await book(); };
/** Every price has come, so the button asks for the ride. */
const settled = () => waitFor(() => { expect(store().pendingFares).toEqual([]); requestButton(); });
const pay = async (name: string) => { await press(await waitFor(() => getButton(name))); await settled(); };
const choose = async (name: RegExp) => { await press(getButton(name)); await settled(); };

/** Holds the answers of `path` until the test says so. */
function hold(path: string, answer: (req: FakeRequest) => Response) {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => { release = resolve; });
  let reached = false;
  backend.onPath(path, async (req) => { reached = true; await opened; return answer(req); });
  return { reached: () => waitFor(() => expect(reached).toBe(true)), release: async () => { await act(async () => { release(); await new Promise((r) => setTimeout(r, 50)); }); } };
}
const whoIsAsking = () => json({
  id: RIDER.id, aud: 'authenticated', role: 'authenticated', phone: RIDER.phone.replace(/^\+/, ''), email: '',
  app_metadata: { provider: 'phone' }, user_metadata: {}, created_at: new Date(0).toISOString(),
});

describe('who pays the ride', { timeout: 30_000 }, () => {
  it('for whoever does not work for a company nothing changes', async () => {
    await open();
    expect(screenText()).not.toContain('Cobrar a');
    expect(queryAllButtons('Personal')).toHaveLength(0);
    getButton('Efectivo');
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ payment_method: 'cash', corporate_account_id: null });
  });

  it('starts with the rider, and a ride they pay never names the company', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    expect(chosen('Personal')).toBe(true);
    expect(chosen('Hostal Vista')).toBe(false);
    expect(payerLine()).toBeNull();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ payment_method: 'cash', corporate_account_id: null });
  });

  it('the company pays: the ride is charged to it, and the sheet says so by the button', async () => {
    companies.push(company('Hostal Vista', { monthly_budget_trc: 20000, current_month_spent: 5000 }));
    await open();
    await pay('Hostal Vista');
    expect(payerLine()).toBe('Cobro a cuenta de Hostal Vista');
    expect([chosen('Hostal Vista'), chosen('Personal')]).toEqual([true, false]);
    expect(screenText()).toContain('Quedan 15,000 CUP este mes');
    // How the rider pays is not asked, nor a code.
    expect(queryAllButtons('Efectivo')).toHaveLength(0);
    expect(screenText()).not.toContain('Código promocional');
    expect(screenText()).not.toMatch(/pagas/i);
    expect(reason()).toBeNull();

    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ payment_method: 'corporate', corporate_account_id: companies[0]!.id, estimated_fare_cup: 1250, promo_code_id: null, discount_amount_cup: 0 });
  });

  it('back to "Personal", the rider pays the way they had chosen', async () => {
    companies.push(company('Hostal Vista'));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 1_000_000, held_balance: 0 }]));
    await open();
    await press(getButton('TriciCoin'));
    await settled();
    await pay('Hostal Vista');
    await pay('Personal');
    expect(payerLine()).toBeNull();
    getButton('TriciCoin');
    expect(store().draft.paymentMethod).toBe('tricicoin');
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ payment_method: 'tricicoin', corporate_account_id: null });
  });

  it('a service of the home starts a trip the rider pays', async () => {
    store().setCorporateAccount({ id: 'left', name: 'Hostal Vista' });
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/^Moto(?! Deportiva)/)));
    expect(store().draft).toMatchObject({ corporateAccount: null, paymentMethod: 'cash', serviceType: 'moto_standard' });
  });

  it('the next booking is paid by the rider, whichever way the one before ended', async () => {
    companies.push(company('Hostal Vista'));
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    await open();
    await pay('Hostal Vista');
    await ask();
    await waitFor(() => expect(store().activeRide).not.toBeNull());
    // While it looks for a driver it still says who pays.
    await waitFor(() => getByText('Lo paga tu empresa'));
    expect(store().draft).toMatchObject({ corporateAccount: null, paymentMethod: 'cash' });
    await act(async () => { store().dismissRide(store().activeRide!.id); });
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    // The trip is still written, so the search bar goes back to the booking sheet.
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getButton(PAID_BY_ME));
    await settled();
    expect(chosen('Personal')).toBe(true);
    expect(payerLine()).toBeNull();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(2));
    expect(inserts()[1]!.body).toMatchObject({ payment_method: 'cash', corporate_account_id: null });
  });
});

describe('why the company would not pay, before asking', { timeout: 30_000 }, () => {
  // Cuba's own clock, as the app reads it. With America/Havana, an hour behind since November 2026, the
  // hours of "an hour each side of now" ended at this very minute, and a case failed when it changed.
  const cuba = (minutes: number) => {
    const at = new Date(Date.now() + minutes * 60_000);
    return new Intl.DateTimeFormat('en-GB', { timeZone: cubaTimeZone(at), hour: '2-digit', minute: '2-digit' }).format(at);
  };

  it.each<[string, () => Partial<Company>, () => string]>([
    ['a vehicle it does not pay', () => ({ allowed_service_types: ['auto_standard', 'triciclo_cargo'] }), () => 'Hostal Vista no paga viajes en Triciclo. Paga: Auto, Mensajería.'],
    ['over its cap for one ride', () => ({ per_ride_cap_trc: 1000 }), () => 'El viaje cuesta 1,250 CUP y Hostal Vista paga hasta 1,000 CUP por viaje.'],
    ['over what is left of the month', () => ({ monthly_budget_trc: 20000, current_month_spent: 19000 }), () => 'El viaje cuesta 1,250 CUP y a Hostal Vista le quedan 1,000 CUP este mes.'],
  ])('%s: it is written, and nothing is sent', async (_name, limits, text) => {
    companies.push(company('Hostal Vista', limits()));
    await open();
    await pay('Hostal Vista');
    expect(reason()).toBe(text());
    expect(isDisabled(requestButton())).toBe(true);
    await ask();
    expect(inserts()).toHaveLength(0);

    // The rider can pay it, and the reason goes.
    await pay('Personal');
    expect(reason()).toBeNull();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ payment_method: 'cash', corporate_account_id: null });
  });

  it('outside the hours it pays, on the clock of Cuba', async () => {
    const [from, until] = [cuba(-180), cuba(-120)];
    companies.push(company('Hostal Vista', { allowed_hours_start: `${from}:00`, allowed_hours_end: `${until}:00` }));
    await open();
    await pay('Hostal Vista');
    expect(reason()).toBe(`Hostal Vista paga viajes de ${from} a ${until}, hora de Cuba.`);
    expect(isDisabled(requestButton())).toBe(true);
  });

  it('a ride for later is judged by its hour, not by the one it is now', async () => {
    const [from, until] = [cuba(-60), cuba(60)];
    companies.push(company('Hostal Vista', { allowed_hours_start: `${from}:00`, allowed_hours_end: `${until}:00` }));
    await open();
    await pay('Hostal Vista');
    expect(reason()).toBeNull();
    await act(async () => { store().setScheduledAt(new Date(Date.now() + 3 * 3_600_000)); });
    await settled();
    expect(reason()).toBe(`Hostal Vista paga viajes de ${from} a ${until}, hora de Cuba.`);
  });

  it('another vehicle it does pay takes the reason away', async () => {
    companies.push(company('Hostal Vista', { allowed_service_types: ['auto_standard'] }));
    await open();
    await pay('Hostal Vista');
    expect(isDisabled(requestButton())).toBe(true);
    await choose(/^Auto(?! Confort)/);
    expect(reason()).toBeNull();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ service_type: 'auto_standard', corporate_account_id: companies[0]!.id });
  });

  it('a delivery, when it pays none', async () => {
    companies.push(company('Hostal Vista', { allowed_service_types: ['triciclo_basico'] }));
    await open();
    await pay('Hostal Vista');
    expect(reason()).toBeNull();
    await press(getButton(/^Mensajería/));
    await waitFor(() => expect(reason()).toBe('Hostal Vista no paga envíos. Paga: Triciclo.'));
  });

  it('its administrator reads that the balance does not cover it, and may still ask: it could have been topped up', async () => {
    companies.push(company('Hostal Vista'));
    backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 1500, held: 400 }]));
    await open();
    await pay('Hostal Vista');
    await waitFor(() => expect(reason()).toBe('Hostal Vista no tiene saldo para este viaje. Puedes recargar en Perfil, Corporativo.'));
    expect(isDisabled(requestButton())).toBe(false);
    await settled();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
  });

  it('a package not written yet is what turns the button off, so that is what is said', async () => {
    companies.push(company('Hostal Vista'));
    backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 0, held: 0 }]));
    await open();
    await pay('Hostal Vista');
    await waitFor(() => expect(reason()).toContain('no tiene saldo'));
    await press(getButton(/^Mensajería/));
    await press(await waitFor(() => getButton('Moto')));
    await waitFor(() => expect(screenText()).toContain('Completa los datos del envío: qué envías'));
    expect(reason()).toBeNull();
    expect(payerLine()).toBe('Cobro a cuenta de Hostal Vista');
  });

  it('with a discount, it says that the company looks at the price before it', async () => {
    companies.push(company('Hostal Vista', { per_ride_cap_trc: 1100 }));
    await open();
    await pay('Hostal Vista');
    expect(reason()).toBe('El viaje cuesta 1,250 CUP y Hostal Vista paga hasta 1,100 CUP por viaje.');
    await act(async () => { store().setShareRide(true); });
    await waitFor(() => expect(reason()).toBe('El viaje cuesta 1,250 CUP antes del descuento y Hostal Vista paga hasta 1,100 CUP por viaje.'));
  });

  it('without a price, the button tries again: a company that would not pay does not turn it off', async () => {
    companies.push(company('Hostal Vista', { allowed_service_types: ['auto_standard'] }));
    await open();
    await pay('Hostal Vista');
    backend.onPath('/rest/v1/service_type_configs', () => { throw new TypeError('Network request failed'); });
    await act(async () => { store().clearFares(); });
    const again = await waitFor(() => getButton('Reintentar'));
    expect(reason()).toBeNull();
    expect(isDisabled(again)).toBe(false);
  });

  it('it is not offered for the ride of someone else', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    await act(async () => { useRideStore.setState({ motoReplacement: { id: 1, guestRequired: true, pausedBooking: null } }); });
    expect(queryAllButtons('Hostal Vista')).toHaveLength(0);
    getButton('Efectivo');

    // Nor once the rider writes who it is for: choosing the company erased it, and the ride went out for the rider.
    await act(async () => { useRideStore.setState({ motoReplacement: null, guestRidesEnabled: true }); });
    getButton('Hostal Vista');
    await press(getButton('Para otra persona'));
    expect(store().draft.guest).not.toBeNull();
    expect(queryAllButtons('Hostal Vista')).toHaveLength(0);
  });

  it('Moto Deportiva is locked, and says why', async () => {
    companies.push(company('Hostal Vista'));
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    await open();
    await pay('Hostal Vista');
    await waitFor(() => expect(screenText()).toContain('No disponible para viajes de empresa o programados'));
  });

  it('in English too', async () => {
    companies.push(company('Hostal Vista', { per_ride_cap_trc: 1000 }));
    await open();
    await pay('Hostal Vista');
    await act(async () => { await i18n.changeLanguage('en'); });
    expect(reason()).toBe('The ride costs 1,250 CUP and Hostal Vista pays up to 1,000 CUP per ride.');
    // The reason names the company: there is no second line for it.
    expect(payerLine()).toBeNull();
  });
});

describe('the server says no', { timeout: 30_000 }, () => {
  // Every answer of tg_rides_validate_corporate (00625, 00722 and 00840) that a rider can meet here.
  it.each([
    ['corporate_insufficient_balance', 'La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador…', 'Hostal Vista no tiene saldo para este viaje. Pídele a su administrador que recargue.', false],
    ['corporate_over_monthly_budget', 'El viaje cuesta 1250 CUP y al presupuesto mensual de la empresa le quedan 0 CUP.', 'Con los viajes en curso, a Hostal Vista no le alcanza el presupuesto del mes.', false],
    ['corporate_over_ride_cap', 'El viaje cuesta 1250 CUP y la empresa paga hasta 900 CUP por viaje.', 'Hostal Vista no paga este viaje. Elige otra forma de pagar.', false],
    ['corporate_service_type_not_allowed', 'La empresa no paga viajes en este tipo de vehículo.', 'Hostal Vista no paga este viaje. Elige otra forma de pagar.', false],
    ['corporate_not_approved', 'La cuenta de la empresa no está habilitada para pagar viajes.', 'Hostal Vista ya no paga tus viajes. Elige otra forma de pagar.', false],
    ['corporate_not_employee', 'No eres empleado activo de esta empresa.', 'Hostal Vista ya no paga tus viajes. Elige otra forma de pagar.', false],
    ['corporate_pilot_only', 'Este negocio pide sus envíos desde su propia página de TriciGo, no desde aquí.', 'Hostal Vista pide desde su página de TriciGo, no desde la app. Elige otra forma de pagar.', true],
  ])('%s: it is read by the button, and the rider can go on', async (details, message, text, blocked) => {
    companies.push(company('Hostal Vista'));
    refusal = { details, message };
    await open();
    await pay('Hostal Vista');
    await ask();
    await waitFor(() => expect(reason()).toBe(text));
    expect(store().activeRide).toBeNull();
    expect(isDisabled(requestButton())).toBe(blocked);

    await pay('Personal');
    expect(reason()).toBeNull();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(2));
    expect(inserts()[1]!.body).toMatchObject({ payment_method: 'cash', corporate_account_id: null });
  });

  it('a delivery is charged to the company too, and says no the same way', async () => {
    companies.push(company('Hostal Vista', { allowed_service_types: ['mensajeria'] }));
    const sent = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'));
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () =>
      json({ code: 'P0001', hint: null, details: 'corporate_insufficient_balance', message: 'La empresa no tiene saldo suficiente…' }, { status: 400 }));
    await open();
    await pay('Hostal Vista');
    expect(reason()).toBe('Hostal Vista no paga viajes en Triciclo. Paga: Mensajería.');
    await press(getButton(/^Mensajería/));
    await press(await waitFor(() => getButton('Moto')));
    expect(reason()).toBeNull();
    await typeInto(getField('Nombre'), 'Ana Pérez');
    await typeInto(getField('Teléfono del destinatario'), '+5355551234');
    await typeInto(getField('Descripción del paquete'), 'Un sobre con papeles');
    await settled();
    await ask();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.body).toMatchObject({ p_ride: { ride_mode: 'cargo', payment_method: 'corporate', corporate_account_id: companies[0]!.id } });
    await waitFor(() => expect(reason()).toBe('Hostal Vista no tiene saldo para este viaje. Pídele a su administrador que recargue.'));
    expect(store().activeRide).toBeNull();
  });

  it('a company of the pilot is not asked twice', async () => {
    companies.push(company('Hostal Vista'));
    refusal = { details: 'corporate_pilot_only', message: '…' };
    await open();
    await pay('Hostal Vista');
    await ask();
    await waitFor(() => expect(reason()).toContain('desde su página de TriciGo'));
    await pay('Personal');
    await pay('Hostal Vista');
    expect(reason()).toContain('desde su página de TriciGo');
    expect(isDisabled(requestButton())).toBe(true);
  });

  it('it stopped paying while the sheet was open: the list is read again, and its name stays until the rider chooses', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await pay('Hostal Vista');
    companies[0]!.status = 'suspended';
    await ask();
    await waitFor(() => expect(isDisabled(requestButton())).toBe(true));
    expect(reason()).toBe('Hostal Vista ya no paga tus viajes. Elige otra forma de pagar.');
    expect(chosen('Hostal Vista')).toBe(true);
    expect(inserts()).toHaveLength(0);
  });

  it('with no connection it does not say that the company is not approved', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await pay('Hostal Vista');
    backend.onPath('/rest/v1/corporate_accounts', () => { throw new TypeError('Network request failed'); });
    await ask();
    await waitFor(() => expect(screenText()).toContain('Sin conexión a internet'));
    expect(reason()).toBeNull();
    expect(payerLine()).toBe('Cobro a cuenta de Hostal Vista');
    expect(screenText()).not.toContain('habilitada');
    expect(inserts()).toHaveLength(0);
  });
});

describe('who pays changes while the ride is being asked for', { timeout: 30_000 }, () => {
  it.each([
    ['from the company to the rider', 'Hostal Vista', 'Personal'],
    ['from the rider to the company', 'Personal', 'Hostal Vista'],
    ['from one company to another', 'Hostal Vista', 'Taller Sol'],
  ])('%s: nothing is sent, and the rider confirms again', async (_name, before, after) => {
    companies.push(company('Hostal Vista'));
    companies.push(company('Taller Sol'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    if (before !== 'Personal') await pay(before);
    const asking = hold('/auth/v1/user', whoIsAsking);
    await ask();
    await asking.reached();
    await press(getButton(after));
    await asking.release();
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: CHANGED })));
    expect(inserts()).toHaveLength(0);

    await settled();
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    const payer = companies.find((c) => c.name === after);
    expect(inserts()[0]!.body).toMatchObject({ payment_method: payer ? 'corporate' : 'cash', corporate_account_id: payer?.id ?? null });
  });

  it.each([
    ['the company', 'Hostal Vista', 'Personal', 'El viaje ya había salido a cuenta de Hostal Vista.'],
    ['the rider', 'Personal', 'Hostal Vista', 'El viaje ya había salido a tu cargo.'],
  ])('once it left, it is paid by %s and the rider is told', async (_name, before, after, said) => {
    companies.push(company('Hostal Vista'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    if (before !== 'Personal') await pay(before);
    const saving = hold('/rest/v1/rides', (req) => (req.method !== 'POST' ? emptyRestResponse(req)
      : json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333331', created_at: new Date().toISOString() }, { status: 201 })));
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await press(getButton(after));
    await saving.release();
    await waitFor(() => expect(store().activeRide).not.toBeNull());
    expect(store().activeRide).toMatchObject({ payment_method: before === 'Personal' ? 'cash' : 'corporate' });
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: said }));
    expect(inserts()).toHaveLength(1);
  });

  it.each([
    ['the company', 'Hostal Vista', 'Personal', 'El viaje ya había salido a cuenta de Hostal Vista.'],
    ['the rider', 'Personal', 'Hostal Vista', 'El viaje ya había salido a tu cargo.'],
  ])('a ride for later that left is paid by %s too, and the notice of the ride says it first', async (_name, before, after, said) => {
    companies.push(company('Hostal Vista'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    if (before !== 'Personal') await pay(before);
    await act(async () => { store().setScheduledAt(new Date(Date.now() + 3 * 3_600_000)); });
    await settled();
    const saving = hold('/rest/v1/rides', (req) => (req.method !== 'POST' ? emptyRestResponse(req)
      : json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333331', created_at: new Date().toISOString() }, { status: 201 })));
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await press(getButton(after));
    await saving.release();
    const notice = () => vi.mocked(Toast.show).mock.calls.map(([shown]) => shown).filter((shown) => shown.text1 === 'Viaje programado');
    await waitFor(() => expect(notice()).toHaveLength(1));
    // One notice: a second one would take the first away.
    expect(notice()[0]!.text2!.startsWith(`${said} `)).toBe(true);
    expect(notice()[0]!.text2).toContain('hora de Cuba');
    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]!.body).toMatchObject({ payment_method: before === 'Personal' ? 'cash' : 'corporate' });
    // The next booking starts paid by the rider.
    expect(store().draft.corporateAccount).toBeNull();
  });

  it('a ride for later that nobody changed says only when it is', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await pay('Hostal Vista');
    await act(async () => { store().setScheduledAt(new Date(Date.now() + 3 * 3_600_000)); });
    await settled();
    await ask();
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Viaje programado' })));
    expect(JSON.stringify(vi.mocked(Toast.show).mock.calls)).not.toContain('ya había salido');
  });

  it('the sheet closed meanwhile sends nothing, and says nothing: there is nothing to confirm', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await pay('Hostal Vista');
    const asking = hold('/auth/v1/user', whoIsAsking);
    await ask();
    await asking.reached();
    await act(async () => { store().resetDraft(); store().setFlowStep('idle'); });
    await asking.release();
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    expect(inserts()).toHaveLength(0);
    expect(store().error).toBeNull();
    expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ text1: CHANGED }));
  });

  // TG-355: what goes out is what the sheet says. A default that lands after the tap changes it.
  it('the default of Settings that arrives after the tap: the rider confirms the ride they pay again', async () => {
    await open();
    const asking = hold('/auth/v1/user', whoIsAsking);
    await ask();
    await asking.reached();
    await act(async () => { store().applyDefaultPaymentMethod('tricicoin'); });
    await asking.release();
    await waitFor(() => expect(store().error).toBe('Cambiaste el viaje. Revisa y confirma de nuevo.'));
    await settled();
    expect(inserts()).toHaveLength(0);
    expect(store().draft.paymentMethod).toBe('tricicoin');
  });

  it('it does not stop a ride the company pays', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await pay('Hostal Vista');
    const asking = hold('/auth/v1/user', whoIsAsking);
    await ask();
    await asking.reached();
    await act(async () => { store().applyDefaultPaymentMethod('tricicoin'); });
    await asking.release();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ payment_method: 'corporate', corporate_account_id: companies[0]!.id });
  });

  it('a refusal of the company before is not said of the one there is now', async () => {
    companies.push(company('Hostal Vista'));
    companies.push(company('Taller Sol'));
    await open();
    await pay('Hostal Vista');
    const answering = hold('/rest/v1/rides', (req) => (req.method !== 'POST' ? emptyRestResponse(req)
      : json({ code: 'P0001', hint: null, details: 'corporate_insufficient_balance', message: 'La empresa no tiene saldo suficiente…' }, { status: 400 })));
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await press(getButton('Taller Sol'));
    await answering.release();
    await settled();
    expect(payerLine()).toBe('Cobro a cuenta de Taller Sol');
    expect(reason()).toBeNull();
    expect(isDisabled(requestButton())).toBe(false);
  });

  it.each([
    ['has nothing', 0, 90_000, null],
    ['has plenty', 90_000, 0, 'Taller Sol no tiene saldo para este viaje. Puedes recargar en Perfil, Corporativo.'],
  ])('nor the balance of the company before, when it %s and its answer comes last', async (_name, before, now, text) => {
    companies.push(company('Hostal Vista'));
    companies.push(company('Taller Sol'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    let release!: () => void;
    const opened = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/rest/v1/rpc/get_corporate_balance', async (req) => {
      const first = (req.body as { p_account_id: string }).p_account_id === companies[0]!.id;
      if (first) await opened;
      return json([{ available: first ? before : now, held: 0 }]);
    });
    await pay('Hostal Vista');
    await pay('Taller Sol');
    await waitFor(() => expect(reason()).toBe(text));
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 50)); });
    expect(reason()).toBe(text);
  });
});

describe('a code and a company', { timeout: 30_000 }, () => {
  const DISCOUNTED = 'Solicitar viaje Triciclo · 1,125 CUP';
  const applyCode = async () => {
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'amigo10');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton(DISCOUNTED));
  };

  it('keeps the home code for Personal, without a discount or a code on the company request', async () => {
    companies.push(company('Hostal Vista'));
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([]));
    backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () => json({ found: false }));
    backend.onPath('/rest/v1/rpc/get_active_promotions', () => json([{
      id: PROMO, code: 'HOME10', type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null,
      title_es: 'Promoción de prueba', body_es: null, image_url: null, valid_until: null,
    }]));
    const checks = () => backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/validate_promo_code')).length;

    await renderScreen(HomeScreen);
    await press((await waitFor(() => getByText('Buscar dirección o lugar…'))).closest('[role="search"]') as HTMLElement);
    await press(await waitFor(() => getByText('Hotel Nacional')));
    await waitFor(() => getButton(DISCOUNTED));
    expect(store().promoEntry.origin).toBe('home');
    const personalChecks = checks();
    expect(personalChecks).toBeGreaterThan(0);

    await pay('Hostal Vista');
    await waitFor(() => getButton(PAID_BY_ME));
    expect(store().promoCode).toBe('HOME10');
    expect(screenText()).toContain('El código HOME10 es solo para los viajes que pagas tú.');
    expect(document.querySelector('[data-testid="fare-promo-line"]')).toBeNull();
    expect(document.querySelector('[data-testid="promo-check-failed-line"]')).toBeNull();
    expect(checks()).toBe(personalChecks);

    await pay('Personal');
    await waitFor(() => getButton(DISCOUNTED));
    // Keeping its origin also keeps TG-355's rule for a larger discount of the place.
    expect(store().promoEntry.origin).toBe('home');
    expect(store().promoCode).toBe('HOME10');
    const restoredChecks = checks();
    expect(restoredChecks).toBeGreaterThan(personalChecks);

    await pay('Hostal Vista');
    await waitFor(() => getButton(PAID_BY_ME));
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({
      payment_method: 'corporate', corporate_account_id: companies[0]!.id,
      estimated_fare_cup: 1250, promo_code_id: null, discount_amount_cup: 0,
    });
    expect(checks()).toBe(restoredChecks);
  });

  it('the company pays the whole price, and the code waits for a ride the rider pays', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await applyCode();
    await pay('Hostal Vista');
    await waitFor(() => getButton(PAID_BY_ME));
    expect(screenText()).toContain('El código AMIGO10 es solo para los viajes que pagas tú.');
    await pay('Personal');
    await waitFor(() => getButton(DISCOUNTED));

    await pay('Hostal Vista');
    await waitFor(() => getButton(PAID_BY_ME));
    // Whatever wrote a discount in the meantime, the company is not charged by it.
    const discounted = { valid: true, promotionId: PROMO, discountAmount: 125, fareCup: 1250 };
    await act(async () => { useRideStore.setState({ promoResult: discounted }); });
    getButton(PAID_BY_ME);
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ corporate_account_id: companies[0]!.id, promo_code_id: null, discount_amount_cup: 0 });
  });

  it('an answer about the code that comes after choosing the company takes nothing off', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    const checking = hold('/rest/v1/rpc/validate_promo_code', () => json({ valid: true, promotion_id: PROMO, code: 'AMIGO10', type: 'percentage', discount_amount: 125 }));
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await checking.reached();
    await press(getButton('Hostal Vista'));
    await checking.release();
    await settled();
    getButton(PAID_BY_ME);
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ corporate_account_id: companies[0]!.id, promo_code_id: null, discount_amount_cup: 0 });
  });

  it('a code still being checked does not hold a ride the company pays, and holds the one the rider pays', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await waitFor(() => getButton('Hostal Vista'));
    const checking = hold('/rest/v1/rpc/validate_promo_code', () => json({ valid: true, promotion_id: PROMO, code: 'AMIGO10', type: 'percentage', discount_amount: 125 }));
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await checking.reached();
    expect(isDisabled(requestButton())).toBe(true);
    await press(getButton('Hostal Vista'));
    await waitFor(() => expect(isDisabled(getButton(PAID_BY_ME))).toBe(false));
    await press(getButton('Personal'));
    expect(isDisabled(requestButton())).toBe(true);
    await press(getButton('Hostal Vista'));
    await ask();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ corporate_account_id: companies[0]!.id, promo_code_id: null, discount_amount_cup: 0 });
    await checking.release();
    expect(inserts()).toHaveLength(1);
    expect(store().activeRide).toMatchObject({ corporate_account_id: companies[0]!.id, discount_amount_cup: 0 });
  });
});

describe('the list of companies', { timeout: 30_000 }, () => {
  const comeBack = () => {
    const listeners: Array<(state: string) => void> = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: () => { listeners.splice(listeners.indexOf(listener), 1); } };
    }) as never);
    return () => act(async () => { for (const listener of [...listeners]) listener('active'); });
  };

  it('is read again when the rider comes back to the app', async () => {
    const back = comeBack();
    await open();
    expect(screenText()).not.toContain('Cobrar a');
    companies.push(company('Hostal Vista'));
    await back();
    await waitFor(() => getButton('Hostal Vista'));
  });

  it('is asked for again until it answers', async () => {
    let reads = 0;
    companies.push(company('Hostal Vista'));
    backend.onPath('/rest/v1/corporate_employees', (req) => {
      reads += 1;
      if (reads === 1) throw new TypeError('Network request failed');
      return restRowsResponse(req, companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c })));
    });
    await open();
    expect(screenText()).not.toContain('Cobrar a');
    await waitFor(() => getButton('Hostal Vista'), 6000);
  });

  it('a change in the profile of the same person does not drop the read on its way', async () => {
    companies.push(company('Hostal Vista'));
    const reading = hold('/rest/v1/corporate_employees', (req) =>
      restRowsResponse(req, companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c }))));
    await open();
    await reading.reached();
    await act(async () => { useAuthStore.getState().setUser({ ...RIDER, full_name: 'Otro Nombre' } as never); });
    await reading.release();
    await waitFor(() => getButton('Hostal Vista'));
  });

  it('is read again when the rider chooses a company: its limits may have changed', async () => {
    companies.push(company('Hostal Vista', { per_ride_cap_trc: 1000 }));
    await open();
    await pay('Hostal Vista');
    expect(isDisabled(requestButton())).toBe(true);
    companies[0]!.per_ride_cap_trc = 0;
    await pay('Personal');
    await pay('Hostal Vista');
    await waitFor(() => expect(isDisabled(requestButton())).toBe(false));
    expect(reason()).toBeNull();
  });

  it('an older answer does not win', async () => {
    const back = comeBack();
    let release!: () => void;
    const opened = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    backend.onPath('/rest/v1/corporate_employees', async (req) => {
      const older = ++reads === 1;
      if (older) await opened;
      return restRowsResponse(req, older ? [] : companies.map((c) => ({ corporate_account_id: c.id, corporate_accounts: c })));
    });
    companies.push(company('Hostal Vista'));
    await open();
    await back();
    await waitFor(() => getButton('Hostal Vista'));
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 50)); });
    getButton('Hostal Vista');
  });

  it('a list that cannot be read again keeps the companies there were', async () => {
    companies.push(company('Hostal Vista'));
    await open();
    await pay('Hostal Vista');
    backend.onPath('/rest/v1/corporate_employees', () => { throw new TypeError('Network request failed'); });
    await act(async () => { store().setCorporateRefusal({ accountId: 'another', code: 'CORPORATE_INSUFFICIENT_BALANCE', fareCup: 1 }); });
    await settled();
    getButton('Hostal Vista');
    expect(reason()).toBeNull();
  });
});
