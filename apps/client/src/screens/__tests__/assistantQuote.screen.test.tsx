// ============================================================
// The price of a trip asked to the passengers' assistant (TG-38, 00886). The assistant only says from
// where, to where and when, in the passenger's words; the app finds the places with them, works out the
// price as the booking does, and one tap opens that booking with the trip already in it.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { Alert, Dimensions, Platform } from 'react-native';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import type { RiderAssistantAction, User } from '@tricigo/types';
import { asScreenText, getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr as text } from '@tricigo/screen-test/i18n';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { clearPoiCaches, formatScheduledAt, scheduleToField } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { pickupNeedsConfirmation } from '@/lib/positionReading';
import AssistantRoute from '../../../app/profile/assistant';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
// Its map needs a phone. What it is asked is what matters: which end, on which point, and with what hint.
const pin = vi.hoisted(() => ({ shown: null as null | { mode: string; initialLocation: object; initialAddress?: string; confirmPrompt?: boolean; confirmHint?: string | null; onConfirm: (address: string, location: object) => void; onClose: () => void } }));
vi.mock('@/components/ConfirmLocationScreen', () => ({ ConfirmLocationScreen: (props: NonNullable<typeof pin.shown>) => { pin.shown = props; return null; } }));

const tr = (key: string, options: Record<string, unknown> = {}) => text(`assistant.${key}`, { ns: 'rider', ...options });
const note = (key: string, options: Record<string, unknown> = {}) => text(`schedule.${key}`, { ns: 'common', ...options });
const RIDER = { id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Marta Ruiz', phone: '+5350000001', level: 'bronce', is_active: true } as unknown as User;
const HOME = { label: 'Casa', kind: 'home', address: 'Neptuno #402, Centro Habana', latitude: 23.1387, longitude: -82.3705, details: 'Apto 4' };
const WORK = { label: 'Oficina', kind: 'work', address: 'Calle 23 #1, Vedado', latitude: 23.1402, longitude: -82.3828 };
const PARK = { id: 7, name: 'Parque Central', display_name: 'Parque Central', address: 'Prado, La Habana', latitude: 23.1376, longitude: -82.3592, category: 'park', tricigo_category: 'park', distance_m: 300 };
/** Each vehicle has its own minimum: a price that came from another one would not be this. */
const MINIMUM = { moto_standard: 700, triciclo_basico: 1250, auto_standard: 1900, auto_confort: 2470 };
const DAY = 86_400_000;
const PROMOTION = { code: 'BIENVENIDA', type: 'percentage_discount', discount_percent: 20, discount_fixed_cup: null, first_ride_only: true, valid_until: null, signup_code: 'MOTO' };
const place = ({ address, latitude, longitude }: { address: string; latitude: number; longitude: number }) => ({ address, location: { latitude, longitude } });
const TRIP = { pickup: place(HOME), dropoff: place(WORK), scheduledAt: null, serviceType: 'triciclo_basico', pickupChosen: true } as const;
const startBooking = (changes: object = {}) => act(async () => useRideStore.getState().startBooking({ ...TRIP, ...changes }));
const cuba = (at: number) => scheduleToField(new Date(at));
const scheduled = (at: number) => asScreenText(tr('quote_when', { when: formatScheduledAt(new Date(at), 'es') }));
const { setLocationPermission } = Location as unknown as { setLocationPermission(status: 'granted' | 'denied'): void };

let backend: FakeSupabase;
let action: RiderAssistantAction;
let weather: { multiplier: number; source: string; pop?: number; potential_multiplier?: number };
let now: number;
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const schedule = () => document.querySelector<HTMLElement>(`[role="switch"][aria-label="${note('toggle')}"]`)!;
const see = (id: string) => waitFor(() => { const el = byId(id); if (!el) throw new Error(`no ${id} in: ${screenText()}`); return el; });
const rated = () => backend.requests.filter((request) => request.path.startsWith('/rest/v1/rpc/rate_assistant_turn')).map((request) => request.body);
const quote = async (changes: Partial<Extract<RiderAssistantAction, { type: 'quote' }>> = {}) => {
  action = { type: 'quote', from: 'casa', to: 'trabajo', when: null, unclear: [], ...changes };
  await renderScreen(AssistantRoute);
  await see('assistant-greeting');
  await typeInto(getField(tr('field')), '¿Cuánto cuesta?');
  await press(getButton(tr('send')));
  return see('assistant-quote');
};
const vehicle = (name: string, price: string) => waitFor(() => getButton(new RegExp(`${name}.*${price}`)));

installFakeLayout();
let flag = true;
beforeEach(async () => {
  flag = true;
  now = Date.now();
  pin.shown = null;
  clearPoiCaches();
  weather = { multiplier: 1, source: 'none' };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_weather_surge_at', () => json(1));
  backend.onPath('/rest/v1/rpc/get_weather_forecast_surge', () => json(weather));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/rpc/search_pois_smart', (request) => json(/parque central/i.test(JSON.stringify(request.body)) ? [PARK] : []));
  backend.onPath('/rest/v1/rpc/search_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/get_my_rider_assistant', () => json({ available: true, reason: null, limit: 20, remaining: 18, firstName: 'Marta', conversation: null }));
  backend.onPath('/rest/v1/rpc/rate_assistant_turn', () => json(true));
  backend.onPath('/rest/v1/feature_flags', (request) => restRowsResponse(request, request.path.includes('scheduled_rides_enabled') ? [{ value: flag }] : []));
  backend.onPath('/rest/v1/customer_profiles', (request) => restRowsResponse(request, [{ id: 'c-1', user_id: RIDER.id, saved_locations: [HOME, WORK], default_payment_method: 'cash' }]));
  backend.onPath('/rest/v1/service_type_configs', (request) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(request.path)?.[1] as keyof typeof MINIMUM;
    return restRowsResponse(request, MINIMUM[slug] ? [{ id: slug, slug, name_es: slug, is_active: true, base_fare_cup: 100, per_km_rate_cup: 50, per_minute_rate_cup: 5, min_fare_cup: MINIMUM[slug], max_passengers: 4 }] : []);
  });
  backend.onFunction('driver-assistant', () => json({ status: 'ok', turnId: 't-1', conversationId: 'c-1', remaining: 17, answer: { text: 'Te preparo el precio aquí abajo.', mood: 'normal', source: null, facts: [], action } }));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/rider_assistant_character:${RIDER.id}`, 'keyla');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false, signupPromo: null });
  vi.mocked(Alert.alert).mockClear();
  await backend.signIn(RIDER);
  useAuthStore.getState().setUser(RIDER);
});

describe('the price of a trip', { timeout: 30_000 }, () => {
  it('from home to work: the saved places, and what each vehicle costs', async () => {
    await quote();
    await vehicle('Moto', '700 CUP');
    await vehicle('Triciclo', '1,250 CUP');
    await vehicle('Auto', '1,900 CUP');
    await vehicle('Confort', '2,470 CUP');
    expect(screenText()).toContain(HOME.address);
    expect(screenText()).toContain(WORK.address);
    expect(backend.requests.filter((request) => request.method === 'POST' && /\/rest\/v1\/rides(\?|$)/.test(request.path))).toEqual([]);
  });
  it('a tap opens the booking with that trip and that vehicle, at the same price', async () => {
    const screen = await (async () => { await quote(); return vehicle('Triciclo', '1,250 CUP'); })();
    await press(screen);
    const { draft, flowStep } = useRideStore.getState();
    expect(flowStep).toBe('selecting');
    expect(draft).toMatchObject({ pickup: { address: HOME.address, notes: 'Apto 4' }, dropoff: { address: WORK.address }, serviceType: 'triciclo_basico', serviceTypeChosen: true, scheduledAt: null });
    // They said where they leave from, for this trip (TG-355): the booking does not ask it again.
    expect(draft.bookingId).toBeTruthy();
    expect(draft.pickup!.chosenFor).toBe(draft.bookingId);
    expect(router.dismissTo).toHaveBeenCalledWith('/(tabs)');
    expect(rated()).toEqual([{ p_turn_id: 't-1', p_helped: null, p_proposal_outcome: 'confirmed' }]);
    await renderScreen(HomeScreen);
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  });
  it('a code that was waiting for the next trip goes with it, and the old trip does not', async () => {
    const store = useRideStore.getState();
    store.carryPromoCode('SUPER10');
    store.setPromoResult({ valid: true, discount: 900 } as never);
    store.setPassengerCount(3);
    await quote();
    await press(await vehicle('Moto', '700 CUP'));
    // The discount was of the price of another trip.
    expect(useRideStore.getState()).toMatchObject({ promoCode: 'SUPER10', promoEntry: { origin: 'carried', autoCheck: true }, promoResult: null, draft: { passengerCount: 1 } });
  });
  it('a code that the home had put for another trip does not', async () => {
    useRideStore.setState({ signupPromoKnown: true, homeHistory: { userId: RIDER.id, proof: 'empty' } });
    useRideStore.getState().prefillHomePromo('BIENVENIDA');
    expect(useRideStore.getState().promoCode).toBe('BIENVENIDA');
    await quote();
    await press(await vehicle('Moto', '700 CUP'));
    expect(useRideStore.getState()).toMatchObject({ promoCode: '', promoEntry: { origin: null } });
  });
  it('a place that is not saved is looked for with the words of the passenger, who chooses it', async () => {
    await quote({ to: 'Parque Central' });
    expect(queryAllButtons(/CUP/)).toEqual([]);
    await press(getButton(new RegExp(`${tr('quote_to')}.*Parque Central`)));
    await press(await waitFor(() => getButton(/Parque Central.*Prado/)));
    await vehicle('Moto', '700 CUP');
    expect(screenText()).not.toContain(tr('quote_point'));
    await press(await vehicle('Moto', '700 CUP'));
    expect(useRideStore.getState().draft.dropoff).toMatchObject({ location: { latitude: PARK.latitude, longitude: PARK.longitude } });
    expect(useRideStore.getState().draft.dropoff!.address).toContain('Parque Central');
    expect(useRideStore.getState().draft.dropoff!.unconfirmed).toBeUndefined();
  });
  it('a place that was not said is empty, and where they are is where they leave from', async () => {
    await quote({ from: null, to: null });
    await waitFor(() => expect(screenText()).toContain('Prado'));
    getButton(new RegExp(`${tr('quote_to')}.*${tr('quote_choose')}`));
    expect(queryAllButtons(/CUP/)).toEqual([]);
  });
  it('where they are is not a place that they chose: the booking can still ask about it', async () => {
    await quote({ from: null });
    await press(await vehicle('Moto', '700 CUP'));
    const { pickup } = useRideStore.getState().draft;
    expect(pickup!.address).toContain('Prado');
    expect(pickup!.chosenFor).toBeUndefined();
  });
  it('nor is it when they say so themselves, as in the booking', async () => {
    await quote({ from: null, unclear: ['from'] });
    await press(getButton(new RegExp(`${tr('quote_from')}.*${tr('quote_choose')}`)));
    await press(await waitFor(() => getButton(/Usar mi ubicación/)));
    await press(await vehicle('Moto', '700 CUP'));
    const { pickup } = useRideStore.getState().draft;
    expect(pickup!.address).toContain('Prado');
    expect(pickup!.chosenFor).toBeUndefined();
  });
  it('an origin that was said and not understood is asked: where they are is not it', async () => {
    await quote({ from: null, unclear: ['from'] });
    // Time for the position to arrive, which with nothing said fills it in.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    getButton(new RegExp(`${tr('quote_from')}.*${tr('quote_choose')}`));
    expect(queryAllButtons(/CUP/)).toEqual([]);
  });
  it('an hour that was said and not understood is asked: there is no price for now until they say so', async () => {
    await quote({ unclear: ['when'] });
    await waitFor(() => expect(screenText()).toContain(HOME.address));
    expect(screenText()).toContain(tr('quote_when_unclear'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(screenText()).not.toContain('CUP');
    await press(getButton(tr('quote_for_now')));
    await vehicle('Moto', '700 CUP');
    expect(screenText()).not.toContain(tr('quote_when_unclear'));
  });
  // Nobody can foresee every way to say a trip: what was understood is in the card, in words, and each part can be changed.
  it('says from where, to where and that it is for now, before any price, and each one can be changed', async () => {
    await quote();
    await vehicle('Moto', '700 CUP');
    const shown = [HOME.address, WORK.address, tr('quote_now'), '700 CUP'].map((words) => screenText().indexOf(words));
    expect(shown).not.toContain(-1);
    expect([...shown].sort((a, b) => a - b)).toEqual(shown);
    getButton(new RegExp(`^${tr('quote_from')}: `));
    getButton(new RegExp(`^${tr('quote_to')}: `));
    await press(schedule());
    await waitFor(() => expect(screenText()).not.toContain(tr('quote_now')));
    expect(screenText()).toContain('hora de Cuba.');
    await press(schedule());
    await waitFor(() => expect(screenText()).toContain(tr('quote_now')));
  });
  it('with an hour it says the day and the hour instead, and never both', async () => {
    const at = Math.ceil((now + 2 * DAY) / 60_000) * 60_000;
    await quote({ when: cuba(at) });
    await waitFor(() => expect(screenText()).toContain(scheduled(at)));
    expect(screenText()).not.toContain(tr('quote_now'));
  });
  it('and while the hour is asked it does not say that it is for now', async () => {
    await quote({ unclear: ['when'] });
    await waitFor(() => expect(screenText()).toContain(tr('quote_when_unclear')));
    expect(screenText()).not.toContain(tr('quote_now'));
    await press(getButton(tr('quote_for_now')));
    await waitFor(() => expect(screenText()).toContain(tr('quote_now')));
  });
  it('without the permission of the location nobody is asked for it', async () => {
    setLocationPermission('denied');
    await quote({ from: null });
    getButton(new RegExp(`${tr('quote_from')}.*${tr('quote_choose')}`));
  });
  it('says that a promotion is not in the price yet, only to who has one', async () => {
    await quote();
    await vehicle('Moto', '700 CUP');
    expect(screenText()).not.toContain(tr('quote_promo'));
  });
  it('and it only reads it: the booking that is half made keeps its code and its answer', async () => {
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([PROMOTION]));
    useRideStore.setState({ signupPromoKnown: true });
    const written = vi.fn();
    const stop = useRideStore.subscribe(({ signupPromoKnown, signupPromo, promoCode }) => written({ signupPromoKnown, signupPromo, promoCode }));
    await quote();
    await vehicle('Moto', '700 CUP');
    await waitFor(() => expect(screenText()).toContain(tr('quote_promo')));
    stop();
    for (const [state] of written.mock.calls) expect(state).toEqual({ signupPromoKnown: true, signupPromo: null, promoCode: '' });
  });
  it('a street and a zone are looked at on the map before anything is requested (00537)', async () => {
    await act(async () => useRideStore.getState().startBooking({
      pickup: { address: 'Vedado', location: HOME, unconfirmed: 'zone' }, dropoff: { address: 'Calle 23 e/ L y M', location: WORK, unconfirmed: 'pin' }, scheduledAt: null, serviceType: null, pickupChosen: true,
    }));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(pin.shown).toMatchObject({ mode: 'pickup', initialLocation: HOME, confirmPrompt: true, confirmHint: 'zone' }));
    const door = { latitude: 23.1401, longitude: -82.3711 };
    await act(async () => pin.shown!.onConfirm('Línea #5, Vedado', door));
    await waitFor(() => expect(pin.shown).toMatchObject({ mode: 'dropoff', initialLocation: WORK, initialAddress: 'Calle 23 e/ L y M', confirmPrompt: true, confirmHint: null }));
    // Closed without moving it: the point stays, and it is not asked again.
    await act(async () => pin.shown!.onClose());
    expect(useRideStore.getState().draft).toMatchObject({ pickup: { address: 'Línea #5, Vedado', location: door }, dropoff: { address: 'Calle 23 e/ L y M' } });
    expect(useRideStore.getState().draft.dropoff!.unconfirmed).toBeUndefined();
    await waitFor(() => getButton(/^Solicitar viaje/));
  });
  it('a street chosen in the card carries that question to the booking', async () => {
    backend.onPath('/rest/v1/rpc/search_streets', () => json([{ name: 'Calle Línea e/ L y M, Vedado', address: 'Calle Línea e/ L y M, Vedado', latitude: 23.1415, longitude: -82.3869, category: 'street', distance_m: 900 }]));
    await quote({ to: 'Calle Línea' });
    await press(getButton(new RegExp(`${tr('quote_to')}.*Calle Línea`)));
    await press(await waitFor(() => getButton(/Calle Línea.*Vedado/)));
    await waitFor(() => expect(screenText()).toContain(tr('quote_point')));
    await press(await vehicle('Moto', '700 CUP'));
    expect(useRideStore.getState().draft.dropoff!.unconfirmed).toBe('pin');
  });
});

describe('over a booking that was half made', { timeout: 30_000 }, () => {
  const openBooking = async (changes: object = {}) => {
    await startBooking(changes);
    await renderScreen(HomeScreen);
  };
  it('the same trip has its price, and the code of their sign-up', async () => {
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([PROMOTION]));
    await openBooking();
    await waitFor(() => getButton(/^Solicitar viaje Triciclo · .*CUP/));
    await waitFor(() => expect(useRideStore.getState().promoCode).toBe('BIENVENIDA'));
    await startBooking({ serviceType: 'moto_standard' });
    await waitFor(() => getButton(/^Solicitar viaje Moto · .*CUP/));
    await waitFor(() => expect(useRideStore.getState()).toMatchObject({ promoCode: 'BIENVENIDA', promoEntry: { origin: 'signup' } }));
  });
  it('the room of the other price is not kept for one that has not arrived yet', async () => {
    await openBooking();
    await waitFor(() => getButton(/^Solicitar viaje Triciclo · .*CUP/));
    await act(async () => layoutView(byId('fare-box')!, { y: 0, height: 143, width: 328 }));
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/pricing_rules', async (request) => { await slow; return restRowsResponse(request, []); });
    await startBooking({ dropoff: place({ ...PARK, address: 'Parque Central' }) });
    await waitFor(() => getButton('Calculando...'));
    expect(byId('fare-box')).toBeNull();
    await act(async () => answer());
    await waitFor(() => getButton(/^Solicitar viaje Triciclo · .*CUP/));
    expect(byId('fare-box')).not.toBeNull();
  });
  it('the map that was open for the other one closes, and opens for a street of this one', async () => {
    await openBooking({ dropoff: { ...place(WORK), unconfirmed: 'zone' } });
    await waitFor(() => expect(pin.shown).toMatchObject({ mode: 'dropoff', confirmHint: 'zone' }));
    await startBooking();
    await waitFor(() => getButton(/^Solicitar viaje Triciclo/));
    await startBooking({ dropoff: { ...place(WORK), unconfirmed: 'zone' } });
    pin.shown = null;
    await startBooking({ pickup: { ...place(HOME), unconfirmed: 'pin' } });
    await waitFor(() => expect(pin.shown).toMatchObject({ mode: 'pickup', confirmHint: null }));
  });
  it('a street closed without confirming it is still the one that they chose: nobody asks if they are still there', async () => {
    await openBooking({ pickup: { ...place(HOME), unconfirmed: 'pin' } });
    await waitFor(() => expect(pin.shown).toMatchObject({ mode: 'pickup' }));
    await act(async () => pin.shown!.onClose());
    const { draft } = useRideStore.getState();
    expect(draft.pickup).toMatchObject(place(HOME));
    expect(pickupNeedsConfirmation(draft.pickup, null, performance.now(), draft.bookingId)).toBe(false);
  });

  const written = [
    ['its stops', () => { useRideStore.getState().addWaypoint(); useRideStore.getState().updateWaypoint(0, 'Línea y G', { latitude: 23.14, longitude: -82.39 }); }],
    ['who receives a delivery', () => { useRideStore.getState().setServiceType('mensajeria'); useRideStore.getState().setDeliveryField('recipientName', 'Ana'); }],
  ] as const;
  it.each(written)('with %s, it is asked before it is lost', async (_what, write) => {
    await startBooking();
    await act(async () => write());
    const before = useRideStore.getState().draft;
    await quote({ to: 'casa', from: 'trabajo' });
    await press(await vehicle('Moto', '700 CUP'));
    expect(Alert.alert).toHaveBeenCalledWith(tr('quote_replace_title'), tr('quote_replace_body'), expect.anything());
    expect(useRideStore.getState().draft).toBe(before);
    expect(rated()).toEqual([]);
    const [keep, replace] = vi.mocked(Alert.alert).mock.calls[0]![2]!;
    expect([keep!.text, replace!.text]).toEqual([tr('quote_replace_no'), tr('quote_replace_yes')]);
    await act(async () => replace!.onPress!());
    expect(useRideStore.getState().draft).toMatchObject({ pickup: { address: WORK.address }, dropoff: { address: HOME.address }, serviceType: 'moto_standard', waypoints: [], delivery: { recipientName: '' } });
  });
  it('with only the two places there is nothing to ask', async () => {
    await startBooking({ serviceType: 'mensajeria' });
    await quote();
    await press(await vehicle('Moto', '700 CUP'));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(useRideStore.getState().draft.serviceType).toBe('moto_standard');
  });
  it('nor with what is left of a trip that was already asked for', async () => {
    await startBooking();
    await act(async () => { written[0][1](); useRideStore.getState().setFlowStep('idle'); });
    await quote();
    await press(await vehicle('Moto', '700 CUP'));
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(useRideStore.getState().draft.waypoints).toEqual([]);
  });
});

describe('next to another trip', { timeout: 30_000 }, () => {
  const ride = (changes: object = {}) => ({ id: 'r-1', customer_id: RIDER.id, status: 'accepted', requester_rides_along: true, ...changes }) as never;
  const closed = async (key: string) => {
    await quote();
    await waitFor(() => expect(screenText()).toContain('1,250 CUP'));
    expect(screenText()).toContain(tr(key));
    expect(queryAllButtons(/CUP/)).toEqual([]);
  };
  it('one that ended and is still on the home: it is closed there first, as with any other booking', async () => {
    useRideStore.setState({ activeRide: ride({ status: 'completed' }), flowStep: 'completed' });
    await closed('quote_unrated');
    expect(screenText()).not.toContain(tr('quote_busy'));
  });
  it('one whose rating waits in the bar of the home does not stop anything, and stays there', async () => {
    const done = ride({ status: 'completed' });
    useRideStore.setState({ activeRide: done, flowStep: 'completed', pendingReviewsById: { 'r-1': done } });
    await quote();
    await press(await vehicle('Moto', '700 CUP'));
    expect(useRideStore.getState()).toMatchObject({ activeRide: null, flowStep: 'selecting', pendingReviewsById: { 'r-1': { id: 'r-1' } }, draft: { guest: null } });
  });
  it('their own one going on behind another booking: where one is the limit, there is nothing to tap', async () => {
    useRideStore.setState({ activeRidesById: { 'r-1': ride() }, trackingRideSlots: true, flowStep: 'selecting', bookingStep: 'selecting' });
    await closed('quote_busy');
  });
  it.each([
    ['who it was for, if it was written', { name: 'Ana', phone: '+5351234567' }, { name: 'Ana', phone: '+5351234567' }],
    ['a name to fill in', null, { name: '', phone: '' }],
  ])('their own one going on, where another can be asked for: it is for somebody else (%s)', async (_what, guest, expected) => {
    useRideStore.setState((s) => ({ guestRidesEnabled: true, activeRidesById: { 'r-1': ride() }, flowStep: 'selecting', bookingStep: 'selecting', draft: { ...s.draft, guest } }));
    await quote();
    await press(await vehicle('Moto', '700 CUP'));
    expect(useRideStore.getState().draft).toMatchObject({ guest: expected, dropoff: { address: WORK.address } });
    expect(Alert.alert).not.toHaveBeenCalled();
  });
  it('with two there is no room for another', async () => {
    useRideStore.setState({ guestRidesEnabled: true, activeRidesById: { 'r-1': ride(), 'r-2': ride({ id: 'r-2', requester_rides_along: false }) } });
    await closed('quote_busy');
  });
});

describe('for another day', { timeout: 30_000 }, () => {
  // As the booking says it (TG-90): an estimate with the forecast of that hour, and never the rain of now.
  // Six hours apart: the app keeps the forecast of each three.
  it.each([
    ['a dry forecast', { multiplier: 1, source: 'forecast', pop: 0.1 }, null, '1,250', 3],
    ['rain in the forecast', { multiplier: 1.5, source: 'forecast', pop: 0.7 }, () => note('forecast_applied', { pct: 70 }), '1,875', 9],
    ['it may rain', { multiplier: 1, source: 'forecast', pop: 0.4, potential_multiplier: 1.5 }, null, '1,250', 15],
    ['no forecast yet', { multiplier: 1, source: 'none' }, () => note('forecast_none'), '1,250', 21],
  ])('%s', async (_name, answer, expected, price, hours) => {
    weather = answer;
    backend.onPath('/rest/v1/rpc/get_weather_surge_at', () => json(2));
    const at = Math.ceil((now + 2 * DAY + hours * 3_600_000) / 60_000) * 60_000;
    await quote({ when: cuba(at) });
    await vehicle('Triciclo', `${price} CUP`);
    expect(screenText()).toContain(note('price_note'));
    if (expected) expect(screenText()).toContain(expected());
    // How much more it would be is of one vehicle, and the card has four.
    expect(screenText()).not.toContain('Si llueve');
    expect(screenText().includes(tr('quote_weather'))).toBe(answer.multiplier > 1);
    await press(await vehicle('Triciclo', `${price} CUP`));
    expect(useRideStore.getState().draft.scheduledAt?.getTime()).toBe(at);
  });
  // The row of the hour says there that it is too far, and nothing of the forecast.
  it.each([
    ['no forecast', { multiplier: 1, source: 'none' }, () => note('forecast_none'), '1,250', 20],
    ['rain in the forecast', { multiplier: 1.5, source: 'forecast', pop: 0.7 }, () => note('forecast_applied', { pct: 70 }), '1,875', 21],
  ])('beyond the days that can be scheduled there is a price and nothing to tap (%s)', async (_name, answer, expected, price, days) => {
    weather = answer;
    await quote({ when: cuba(now + days * DAY) });
    await waitFor(() => expect(screenText()).toContain(`${price} CUP`));
    expect(screenText()).toContain(tr('quote_estimate'));
    expect(screenText()).toContain(expected());
    expect(queryAllButtons(/CUP/)).toEqual([]);
  });
});

// Seen on an iPhone 17 on 2027-01-02: the wheel came up under what the conversation shows, and a tap on the
// day or the hour seemed to do nothing. jsdom has no layout: the test says where each view is.
describe('the wheel of the day and the hour on an iPhone', { timeout: 30_000 }, () => {
  const platform = Platform as { OS: string };
  const os = platform.OS;
  beforeEach(() => { platform.OS = 'ios'; });
  afterEach(() => { platform.OS = os; vi.restoreAllMocks(); });

  it.each([
    ['the day', 'day', { fontScale: 1, top: 365, height: 402, fields: 745 }],
    ['the hour', 'hour', { fontScale: 1, top: 365, height: 402, fields: 745 }],
    ['the hour, with large text and less room than the wheel', 'hour', { fontScale: 2, top: 330, height: 190, fields: 800 }],
  ] as const)('%s: "Listo" comes up over the field to write', async (_name, field, { fontScale, top, height, fields }) => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
    const card = await quote({ when: cuba(now + 2 * DAY) });
    const list = Array.from(document.querySelectorAll<HTMLElement>('*')).find((el) => 'getScrollResponder' in el && el.contains(card))!;
    const scrollTo = vi.fn();
    Object.assign(list, { scrollTo });
    await press(await waitFor(() => getButton(new RegExp(`^${note(field)}:`))));
    const done = Array.from(card.querySelectorAll('*')).find((el) => el.textContent === text('done') && '__reactLayoutHandler' in el)!;
    const wheel = 216;
    const button = 36;
    await act(async () => {
      await layoutView(list, { y: top, height });
      await layoutView(list.firstElementChild!, { y: top, height: 1400 });
      await layoutView(done, { y: fields + wheel, height: button });
    });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: fields + wheel + button + 20 - (top + height), animated: true }));
  });
});

describe('when there is no price', { timeout: 30_000 }, () => {
  it.each([
    ['too close', { ...WORK, latitude: HOME.latitude + 0.0005, longitude: HOME.longitude }, () => text('ride.too_close_cta', { ns: 'rider' })],
    ['too far', { ...WORK, latitude: 20.0247, longitude: -75.8219 }, () => text('ride.too_far_cta', { ns: 'rider' })],
    ['outside Cuba', { ...WORK, latitude: 25.7617, longitude: -80.1918 }, () => text('ride.out_of_area_dropoff_msg', { ns: 'rider' })],
  ])('%s, it says why and does not offer to try again', async (_name, place, why) => {
    backend.onPath('/rest/v1/customer_profiles', (request) => restRowsResponse(request, [{ id: 'c-1', user_id: RIDER.id, saved_locations: [HOME, place] }]));
    await quote();
    await waitFor(() => expect(screenText()).toContain(why()));
    expect(queryAllButtons(/CUP/)).toEqual([]);
    expect(queryAllButtons(tr('try_again'))).toEqual([]);
  });
  it('without a network it can be tried again', async () => {
    const answer = () => { throw new TypeError('Network request failed'); };
    backend.onPath('/rest/v1/service_type_configs', answer);
    await quote();
    await waitFor(() => expect(screenText()).toContain(tr('quote_failed')));
    backend.onPath('/rest/v1/service_type_configs', (request) => restRowsResponse(request, [{ id: 'x', slug: 'x', is_active: true, base_fare_cup: 100, per_km_rate_cup: 50, per_minute_rate_cup: 5, min_fare_cup: 990, max_passengers: 4 }]));
    await press(getButton(tr('try_again')));
    await vehicle('Moto', '990 CUP');
  });
  it('with a trip under way the price is there, and nothing that would touch that trip', async () => {
    await act(async () => useRideStore.setState({ activeRide: { id: 'r-1', status: 'accepted' } as never }));
    await quote();
    await waitFor(() => expect(screenText()).toContain('1,250 CUP'));
    expect(screenText()).toContain(tr('quote_busy'));
    expect(queryAllButtons(/CUP/)).toEqual([]);
  });
});

// The last one: the app keeps what it read of the flag for some minutes.
describe('where nothing can be scheduled', () => {
  it('there is no hour to choose, and it says so', async () => {
    flag = false;
    // What the app read of the flag in the tests before is too old by now.
    vi.useFakeTimers({ now: Date.now() + 3_600_000, toFake: ['Date'] });
    await quote({ unclear: ['when'] });
    await waitFor(() => expect(screenText()).toContain(tr('quote_when_now_only')));
    expect(screenText()).not.toContain(tr('quote_when_unclear'));
    await press(getButton(tr('quote_for_now')));
    await vehicle('Moto', '700 CUP');
    expect(screenText()).toContain(tr('quote_now'));
    vi.useRealTimers();
  });
  it('an hour that was understood has a price that is only an idea, and can be changed to now', async () => {
    flag = false;
    vi.useFakeTimers({ now: Date.now() + 2 * 3_600_000, toFake: ['Date'] });
    const at = Math.ceil((Date.now() + DAY) / 60_000) * 60_000;
    await quote({ when: cuba(at) });
    await waitFor(() => expect(screenText()).toContain(scheduled(at)));
    await waitFor(() => expect(screenText()).toContain(tr('quote_estimate')));
    expect(queryAllButtons(/CUP/)).toEqual([]);
    await press(getButton(tr('quote_for_now')));
    await vehicle('Moto', '700 CUP');
    expect(screenText()).toContain(tr('quote_now'));
    vi.useRealTimers();
  });
  // Seen on an iPhone on 2027-01-02: the price had the rain in it, and only the row of the hour, which is not there, says so.
  it('says that the price has the rain of that hour', async () => {
    flag = false;
    weather = { multiplier: 1.5, source: 'forecast', pop: 0.7 };
    vi.useFakeTimers({ now: Date.now() + 8 * 3_600_000, toFake: ['Date'] });
    await quote({ when: cuba(Date.now() + DAY) });
    await waitFor(() => expect(screenText()).toContain('1,875 CUP'));
    expect(schedule()).toBeNull();
    expect(screenText()).toContain(note('forecast_applied', { pct: 70 }));
    vi.useRealTimers();
  });
});
