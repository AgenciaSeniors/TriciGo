// A parcel of the business pilot that nobody receives (TG-447, S13b). The server half (S13a) does not exist
// yet: `server` below answers as the contract says (docs/superpowers/specs/2026-12-25-tg5-undelivered-parcel-contract.md).
import { Linking } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rideService, type DriverParcel } from '@tricigo/api';
import { advance, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { DriverProfile, Ride } from '@tricigo/types';
import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';

vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/components/trip/TripSheetViewport', () => ({ TripSheetViewport: () => null }));
vi.mock('@/hooks/useDriverRide', () => ({
  requestTripSync: vi.fn(),
  useDriverRideActions: () => ({ advanceStatus: vi.fn(), cancelTrip: vi.fn(), isAdvancing: false }),
}));

const p = (key: string, opts?: Record<string, unknown>) => tr(`parcel.${key}`, { ns: 'driver', ...opts });
const cancel = () => tr('trip.cancel_trip', { ns: 'driver' });
const RIDE = '33333333-3333-4333-8333-333333333333';
const DOOR = { latitude: 23.13, longitude: -82.35 };
const FAR = { latitude: 23.13, longitude: -82.36 };

let backend: FakeSupabase;
let openURL: ReturnType<typeof vi.spyOn>;
/** What the server knows. The clock of the wait is the test's. */
let server: { row: DriverParcel | null; attempts: Set<string>; down: boolean; missing: boolean; hold: null | Promise<void> };

const row = (over: Partial<DriverParcel> = {}): DriverParcel => ({
  ride_id: RIDE, kind: 'delivery', state: 'on_board', wait_left_s: null, failed_contacts: 0, contacts_needed: 2,
  instructions: null, driver_share_cup: 1_700, ...over,
});
const refuse = (details: string) => json({ code: 'P0001', message: 'Texto del servidor.', details, hint: null }, { status: 400 });

async function answer(req: FakeRequest): Promise<Response> {
  const name = req.path.split('/').pop();
  const body = req.body as Record<string, unknown>;
  if (server.missing) return json({ code: 'PGRST202', message: `Could not find the function public.${name}` }, { status: 404 });
  if (server.hold) await server.hold;
  if (server.down) throw new TypeError('Network request failed');
  const now = server.row;
  if (name === 'get_driver_parcel' || !now) return json(now);
  if (name === 'driver_start_absence') {
    if (body.p_lat == null) return refuse('parcel_no_position');
    server.row = { ...now, state: 'at_door', wait_left_s: 300 };
  } else if (name === 'driver_log_failed_contact') {
    server.attempts.add(String(body.p_attempt_id));
    server.row = { ...now, failed_contacts: server.attempts.size };
  } else if (body.p_reason === 'cannot_continue') {
    server.row = { ...now, state: 'support', wait_left_s: null };
  } else {
    if (body.p_reason === 'nobody_there' && (now.wait_left_s ?? 0) > 0) return refuse('parcel_wait_not_over');
    server.row = { ...now, state: 'waiting', wait_left_s: 1_800 };
  }
  return json(server.row);
}

const RPCS = ['get_driver_parcel', 'driver_start_absence', 'driver_log_failed_contact', 'driver_report_parcel'];
const calls = (name: string) => backend.requests.filter((r) => r.path === `/rest/v1/rpc/${name}`);
const settle = async () => { for (let i = 0; i < 4; i += 1) await advance(50); };
const tap = async (label: string) => { await press(getButton(label)); await settle(); };

async function mount(ride: Partial<Ride> = {}, at: typeof DOOR | null = DOOR) {
  useDriverStore.setState({ profile: { id: 'driver-1', user_id: 'user-1' } as DriverProfile });
  useDriverRideStore.getState().reset();
  useDriverRideStore.setState({
    activeTrip: {
      id: RIDE, driver_id: 'driver-1', customer_id: 'customer-1', corporate_account_id: 'company-1',
      status: 'in_progress', ride_mode: 'cargo', service_type: 'moto_standard', payment_method: 'corporate',
      pickup_address: 'Tienda', pickup_location: { latitude: 23.13, longitude: -82.38 },
      dropoff_address: 'Destino', dropoff_location: DOOR, estimated_fare_cup: 2_500, estimated_distance_m: 3_000, ...ride,
    } as Ride,
  });
  useLocationStore.setState({ latitude: at?.latitude ?? null, longitude: at?.longitude ?? null, heading: null });
  await renderScreen(DriverTripView);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  server = { row: row(), attempts: new Set(), down: false, missing: false, hold: null };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{
    ride_id: RIDE, package_description: 'Caja', recipient_name: 'Rosa', recipient_phone: '+5355550000',
    pickup_photo_url: 'https://example.invalid/p.jpg', delivery_otp_validated_at: null, delivery_photo_url: null,
  }]));
  for (const rpc of RPCS) backend.onPath(`/rest/v1/rpc/${rpc}`, answer);
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue(backend.client.channel('test-stops'));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('every other ride works as today', () => {
  it.each([
    ['a ride of a company that is not in the pilot', () => { server.row = null; }],
    ['a server without the pilot', () => { server.missing = true; }],
  ])('%s: the cancel button, and it is asked for once', async (_, prepare) => {
    prepare();
    await mount();
    await advance(60_000);
    expect(queryAllButtons(cancel())).toHaveLength(1);
    expect(queryAllButtons(p('report'))).toHaveLength(0);
    expect(calls('get_driver_parcel')).toHaveLength(1);
  });

  it.each([['a passenger of a company', { ride_mode: 'passenger' as const }], ['a personal shipment', { corporate_account_id: null }]])(
    '%s asks for nothing', async (_, ride) => {
      await mount(ride);
      expect(calls('get_driver_parcel')).toHaveLength(0);
      expect(queryAllButtons(cancel())).toHaveLength(1);
    });

  it('before the pickup a shipment of the pilot can be canceled, and says the amount of the server', async () => {
    server.row = row({ state: 'to_pickup' });
    await mount({ status: 'accepted' });
    expect(queryAllButtons(cancel())).toHaveLength(1);
    expect(screenText()).toContain('1,700');
    expect(screenText()).not.toContain('2,125'); // 2,500 less the general 15%
  });
});

describe('nobody receives it', () => {
  it('waits at the door, counts the calls nobody answered and tells the shop', async () => {
    await mount();
    expect(queryAllButtons(cancel())).toHaveLength(0);
    await tap(p('report'));
    await tap(p('nobody_there'));
    expect(calls('driver_start_absence')[0]!.body).toEqual({ p_ride_id: RIDE, p_lat: DOOR.latitude, p_lng: DOOR.longitude });
    expect(screenText()).toContain(p('door_title'));
    // The recipient can still show up: the code is there.
    expect(queryAllButtons(tr('trip.validate_otp', { ns: 'driver' })).length).toBeGreaterThan(0);
    expect(isDisabled(getButton(p('not_delivered')))).toBe(true);
    expect(screenText()).toContain(p('missing_calls'));

    // Opening the dialer counts nothing, and neither does an answered call.
    await tap(p('call', { name: 'Rosa' }));
    expect(openURL).toHaveBeenCalledWith('tel:+5355550000');
    await tap(p('answered'));
    expect(calls('driver_log_failed_contact')).toHaveLength(0);

    for (const done of [1, 2]) {
      await tap(p('call', { name: 'Rosa' }));
      await tap(p('not_answered'));
      expect(screenText()).toContain(p('calls', { done, needed: 2 }));
    }
    expect(server.attempts.size).toBe(2);
    expect(isDisabled(getButton(p('not_delivered')))).toBe(true);
    expect(screenText()).toContain(p('missing_time'));

    // The time runs out: the phone asks the server, and the server says so too.
    server.row = { ...server.row!, wait_left_s: 0 };
    await advance(301_000);
    await settle();
    expect(screenText()).toContain(p('time_over'));
    await tap(p('not_delivered'));
    expect(calls('driver_report_parcel')[0]!.body).toMatchObject({ p_reason: 'nobody_there', p_note: null, p_lat: DOOR.latitude });
    expect(screenText()).toContain(p('waiting_title'));
    expect(screenText()).toContain('30:00');
  });

  it('far from the destination it is not offered; that the driver cannot go on, yes', async () => {
    await mount({}, FAR);
    await tap(p('report'));
    expect(isDisabled(getButton(p('nobody_there')))).toBe(true);
    expect(isDisabled(getButton(p('refused')))).toBe(true);
    expect(screenText()).toContain(p('only_near'));
    expect(isDisabled(getButton(p('cannot_continue')))).toBe(false);
  });

  it('a call that did not reach the server is sent again with the same id', async () => {
    server.row = row({ state: 'at_door', wait_left_s: 200 });
    await mount();
    await tap(p('call', { name: 'Rosa' }));
    server.down = true;
    await tap(p('not_answered'));
    expect(screenText()).toContain(p('error_offline'));
    server.down = false;
    await tap(p('not_answered'));
    const ids = calls('driver_log_failed_contact').map((c) => (c.body as { p_attempt_id: string }).p_attempt_id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(screenText()).toContain(p('calls', { done: 1, needed: 2 }));
    expect(screenText()).not.toContain(p('error_offline'));
  });

  it('two quick taps send one report', async () => {
    server.row = row({ state: 'at_door', wait_left_s: 0, failed_contacts: 2 });
    await mount();
    let release!: () => void;
    server.hold = new Promise<void>((resolve) => { release = resolve; });
    const button = getButton(p('not_delivered'));
    await press(button);
    await press(button);
    release();
    await settle();
    expect(calls('driver_report_parcel')).toHaveLength(1);
  });

  it('the server has the last word on the time', async () => {
    server.row = row({ state: 'at_door', wait_left_s: 0, failed_contacts: 2 });
    await mount();
    server.row = { ...server.row, wait_left_s: 1 };
    await tap(p('not_delivered'));
    expect(screenText()).toContain(p('error_wait'));
    expect(screenText()).toContain(p('door_title'));
  });

  it('a phone whose clock jumps an hour does not end the wait by itself', async () => {
    server.row = row({ state: 'at_door', wait_left_s: 200, failed_contacts: 2 });
    await mount();
    vi.setSystemTime(Date.now() - 3_600_000);
    await advance(1_000);
    expect(screenText()).toContain('3:20');
    expect(isDisabled(getButton(p('not_delivered')))).toBe(true);
  });
});

describe('after the report', () => {
  it('the recipient refused it: straight to the shop', async () => {
    await mount();
    await tap(p('report'));
    await tap(p('refused'));
    expect(calls('driver_report_parcel')[0]!.body).toMatchObject({ p_reason: 'refused' });
    expect(screenText()).toContain(p('waiting_title'));
  });

  it('cannot go on: says what happened, and support takes it', async () => {
    await mount({}, FAR);
    await tap(p('report'));
    await tap(p('cannot_continue'));
    expect(isDisabled(getButton(p('send')))).toBe(true);
    await typeInto(getField(p('note_label')), '  Se rompió la moto ');
    await tap(p('send'));
    expect(calls('driver_report_parcel')[0]!.body).toMatchObject({ p_reason: 'cannot_continue', p_note: 'Se rompió la moto' });
    expect(screenText()).toContain(p('support_title'));
    expect(queryAllButtons(p('report'))).toHaveLength(0);
    expect(queryAllButtons(cancel())).toHaveLength(0);
    await tap(p('write_support'));
    expect(String(openURL.mock.calls.at(-1)![0])).toContain('33333333');
  });

  it('while the shop decides, the driver can still say that they cannot go on, and nothing else', async () => {
    server.row = row({ state: 'waiting', wait_left_s: 900 });
    await mount();
    await tap(p('report'));
    expect(queryAllButtons(p('nobody_there'))).toHaveLength(0);
    expect(queryAllButtons(p('refused'))).toHaveLength(0);
    expect(queryAllButtons(p('cannot_continue'))).toHaveLength(1);
  });

  it('what support decides shows up by itself; with the parcel in the hands of TriciGo there is no delivery', async () => {
    server.row = row({ state: 'waiting', wait_left_s: 900 });
    await mount();
    const code = tr('trip.validate_otp', { ns: 'driver' });
    expect(queryAllButtons(code).length).toBeGreaterThan(0);
    server.row = row({ state: 'held', instructions: 'Llévalo a la oficina de 23 y 12.' });
    await advance(15_000);
    await settle();
    expect(screenText()).toContain(p('held_title'));
    expect(screenText()).toContain('Llévalo a la oficina de 23 y 12.');
    expect(queryAllButtons(code)).toHaveLength(0);
  });

  it('a return says that it goes back to the business, and is handed over with the code', async () => {
    server.row = row({ kind: 'return' });
    await mount();
    expect(screenText()).toContain(p('return_title'));
    expect(queryAllButtons(tr('trip.validate_otp', { ns: 'driver' })).length).toBeGreaterThan(0);
    expect(queryAllButtons(cancel())).toHaveLength(0);
  });
});

describe('with a bad connection', () => {
  it('a read that fails changes nothing and is asked again', async () => {
    server.down = true;
    await mount();
    expect(queryAllButtons(p('report'))).toHaveLength(0);
    server.down = false;
    await advance(15_000);
    await settle();
    expect(queryAllButtons(p('report'))).toHaveLength(1);
  });

  it('an answer that was on its way does not undo what the driver did after', async () => {
    await mount();
    let release!: () => void;
    server.hold = new Promise<void>((resolve) => { release = resolve; });
    const old = row();
    backend.onPath('/rest/v1/rpc/get_driver_parcel', async () => { await server.hold; return json(old); });
    await advance(15_000); // the read leaves
    const held = server.hold;
    server.hold = null;
    await tap(p('report'));
    await tap(p('refused'));
    expect(screenText()).toContain(p('waiting_title'));
    release();
    await held;
    await settle();
    expect(screenText()).toContain(p('waiting_title'));
  });
});
