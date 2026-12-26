// ============================================================
// TG-10: following a ride that was booked for someone else (/track/[id]).
//
// Whoever booked it does not travel. The page told them "En camino a recogerte", "Estás llegando a
// tu destino", "¿Llegaste a tu destino?" and "¿Cómo te fue con tu conductor?", and the message they
// shared said "Sigue mi viaje". Every state is read here in the three languages.
//
// The real page and services, against a fake backend. The map is left out.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/services/geoService', () => ({ fetchRoute: async () => ({ coordinates: [], distance_m: 2000, duration_s: 540 }) }));

import TrackRidePage from '@/app/track/[id]/page';
import { forgetRideShared } from '@/lib/rideShare';
import { travelerTexts } from '@/__tests__/helpers/travelerWords';
import { DROPOFF, PICKUP, RIDE_ID, TOKEN, serveRide, type TrackServer } from './trackServer';

vi.setConfig({ testTimeout: 20_000 });

const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });
const NAME = 'Ana P.';
const GUEST = { requester_rides_along: false };

let server: TrackServer;

async function open(extra: Record<string, unknown> = {}, before: (s: TrackServer) => void = () => undefined): Promise<void> {
  server = await serveRide({ ...GUEST, ...extra });
  server.backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) => restRowsResponse(req, [{ passenger_display_name: NAME, requester_phone: null }]));
  before(server);
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
}

beforeEach(() => { forgetRideShared(RIDE_ID); });
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => { await i18n.changeLanguage('es'); });
});

const DAY = new Date().toISOString();
const asks = (target: 'pickup' | 'destination') => ({
  gps_check_distance_m: 240, gps_override_requested_at: DAY, gps_override_target: target,
  gps_override_request_id: '77777777-7777-4777-8777-777777777777', gps_override_confirmed_at: null, gps_override_rejection_id: null,
});
const refused = { gps_override_rejection_id: '88888888-8888-4888-8888-888888888888', gps_override_rejected_at: DAY };
const STATES: [string, Record<string, unknown>, ((s: TrackServer) => void)?][] = [
  ['searching', { status: 'searching', driver_id: null }],
  ['accepted', { status: 'accepted' }],
  ['the driver on the way, close to the pickup', { status: 'driver_en_route' }, (s) => { s.driverAt = PICKUP; }],
  ['the driver at the pickup', { status: 'arrived_at_pickup', driver_arrived_at: DAY }],
  ['the driver says they are at the pickup, and the GPS doubts it', { status: 'driver_en_route', ...asks('pickup') }],
  ['the driver says they are at the destination, and the GPS doubts it', { status: 'in_progress', pickup_at: DAY, ...asks('destination') }],
  ['the driver was told that nobody confirmed the pickup', { status: 'driver_en_route', ...asks('pickup'), ...refused }],
  ['the driver was told that nobody confirmed the destination', { status: 'in_progress', pickup_at: DAY, ...asks('destination'), ...refused }],
  ['another search, after the driver canceled', { status: 'searching', driver_id: null, driver_redispatch_at: DAY }],
  ['the trip, close to the destination', { status: 'in_progress', pickup_at: DAY }, (s) => { s.driverAt = DROPOFF; }],
  ['the driver without GPS', { status: 'accepted', driver_gps_status: 'unavailable' }],
  ['the driver asks to end it', {
    status: 'in_progress', payment_method: 'tricicoin', pickup_at: DAY, finish_requested_at: DAY,
  }],
  ['the driver asks to end it, and their name did not load', {
    status: 'in_progress', payment_method: 'tricicoin', pickup_at: DAY, finish_requested_at: DAY,
  }, (s) => { s.backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () => json(null)); }],
  ['at the destination', { status: 'arrived_at_destination', pickup_at: DAY }],
  ['completed', { status: 'completed', final_fare_cup: 1250, completed_at: DAY }],
  ['completed and paid with TriciCoin, with the tip', { status: 'completed', payment_method: 'tricicoin', final_fare_cup: 1250, completed_at: DAY, tip_amount: 0 }],
  ['canceled', { status: 'canceled', canceled_at: DAY, cancellation_reason: 'too_far' }],
  ['disputed', { status: 'disputed', final_fare_cup: 1250, completed_at: DAY }],
];

describe.each(['es', 'en', 'pt'] as const)('nothing says that whoever booked it travels (%s)', (lng) => {
  it.each(STATES)('%s', async (_state, extra, before) => {
    await act(async () => { await i18n.changeLanguage(lng); });
    await open(extra, before);
    await waitFor(() => getByText(i18n.t('guest_ride.ride_for', { ns: 'web', lng, name: NAME })));
    const question = extra.status === 'completed' ? 'guest_ride.rate_question'
      : extra.finish_requested_at || extra.gps_override_target === 'destination' ? 'track.finish_title_guest'
      : extra.gps_override_target === 'pickup' ? 'guest_ride.arrival_title' : null;
    if (question) await waitFor(() => getByText(i18n.t(question, { ns: 'web', lng, name: NAME, driver: 'Carlos' })));
    expect(travelerTexts(lng)).toEqual([]);
  });
});

describe('the answer to an arrival', () => {
  it.each(['pickup', 'destination'] as const)('says that the driver knows that nobody confirmed it (%s)', async (target) => {
    await open({ status: target === 'pickup' ? 'driver_en_route' : 'in_progress', ...asks(target), ...refused });
    await waitFor(() => getByText(web('guest_ride.arrival_refusal_saved')));
  });

  it.each(['es', 'en', 'pt'] as const)('a no that could not be sent speaks of the driver, not of theirs (%s)', async (lng) => {
    await act(async () => { await i18n.changeLanguage(lng); });
    await open({ status: 'driver_en_route', ...asks('pickup') }, (s) => {
      s.backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }));
    });
    await press(await waitFor(() => getButton(i18n.t('guest_ride.arrival_no', { ns: 'web', lng }))));
    await waitFor(() => getByText(i18n.t('track.arrival_no_not_sent', { ns: 'web', lng })));
    expect(travelerTexts(lng)).toEqual([]);
  });
});

describe.each(['es', 'en', 'pt'] as const)('canceling it (%s)', (lng) => {
  it.each(['driver_en_route', 'arrived_at_pickup'])('%s: neither the note nor the reasons speak of who booked it', async (status) => {
    await act(async () => { await i18n.changeLanguage(lng); });
    await open({ status });
    await waitFor(() => getByText(i18n.t('guest_ride.ride_for', { ns: 'web', lng, name: NAME })));
    await press(getButton(i18n.t('ride.cancel_ride', { ns: 'rider', lng })));
    expect(travelerTexts(lng, document.querySelector('[role="dialog"]')!)).toEqual([]);
    const dialog = document.querySelector('[role="dialog"]')!.textContent!;
    expect(dialog).toContain(i18n.t('guest_ride.cancel_reason_safety', { ns: 'web', lng }));
    expect(dialog).not.toContain(i18n.t('ride.cancel_reason_safety', { ns: 'rider', lng }));
  });
});

describe('what it says instead', () => {
  it.each([
    ['driver_en_route', () => web('track.step_en_route_guest', { name: NAME })],
    ['arrived_at_pickup', () => web('track.arrived_hint_guest', { name: NAME })],
  ])('%s names who is picked up', async (status, text) => {
    await open({ status });
    await waitFor(() => getByText(text()));
  });

  it('close to the destination, who is arriving', async () => {
    await open({ status: 'in_progress' }, (s) => { s.driverAt = DROPOFF; });
    await waitFor(() => getByText(web('track.approaching_dest_guest', { name: NAME })));
  });

  it('in cash, that the driver asks whoever travels for it', async () => {
    await open({ status: 'accepted', payment_method: 'cash' });
    await waitFor(() => getByText(web('guest_ride.payer_cash', { price: '~1,250 CUP' })));
    // How it is paid is the payment line's (TG-109), an estimate like the price.
    getByText(tr('ride_payment.before_cash', { ns: 'rider', amount: '~1,250 CUP' }));
  });

  it('without the name yet, it still says that the ride is for someone else', async () => {
    server = await serveRide({ ...GUEST });
    await renderScreen(TrackRidePage);
    await waitFor(() => getByText(web('guest_ride.guest_ride')));
    getByText(web('track.step_en_route_pickup'));
  });

  it('a read of the name that did not get through is tried again', async () => {
    await open({}, (s) => s.backend.onPath('/rest/v1/rpc/get_ride_guest_details', () => json({ message: 'down' }, { status: 503 })));
    getByText(web('guest_ride.guest_ride'));
    server.backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) => restRowsResponse(req, [{ passenger_display_name: NAME, requester_phone: null }]));
    await waitFor(() => expect(screenText()).toContain(web('guest_ride.ride_for', { name: NAME })), 9_000);
  });

  it('whoever travels keeps reading it in second person', async () => {
    server = await serveRide({ status: 'driver_en_route' });
    await renderScreen(TrackRidePage);
    await waitFor(() => getByText(web('track.step_en_route')));
    getByText(web('track.your_driver'));
    expect(queryAllByText(web('guest_ride.guest_ride'))).toHaveLength(0);
  });
});

describe('sharing it', () => {
  const share = vi.fn<(data: ShareData) => Promise<void>>(async () => undefined);
  const url = `https://tricigo.com/track/share/${TOKEN}`;
  beforeEach(() => {
    share.mockClear();
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  });
  afterEach(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  const sent = () => share.mock.calls.map(([data]) => data.text);

  it('the message says whose ride it is', async () => {
    await open();
    await waitFor(() => getByText(web('guest_ride.ride_for', { name: NAME })));
    await press(getButton(web('track.share_ride')));
    expect(sent()).toEqual([web('track.share_message_guest', { name: NAME, url })]);
  });

  it('for a package, that it is a delivery', async () => {
    server = await serveRide({ ride_mode: 'cargo' });
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(tr('delivery_trip.share_trip', { ns: 'rider' }))));
    expect(sent()).toEqual([web('track.share_message_delivery', { url })]);
  });

  it('whoever travels shares "mi viaje"', async () => {
    server = await serveRide();
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(web('track.share_ride'))));
    expect(sent()).toEqual([tr('web.share_trip_message', { url })]);
  });
});

describe('SOS', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); }); // jsdom cannot open tel:

  async function callSos() {
    await press(await waitFor(() => getButton(web('track.sos_button_aria'))));
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]')?.textContent).toContain(web('guest_ride.sos_body'));
    await press(getButton(web('track.sos_call')));
  }

  it('registers it and does not write to the contacts of who booked: they do not travel', async () => {
    await open({ status: 'in_progress' }, (s) => {
      s.backend.onPath('/rest/v1/incident_reports', () => json({ id: 'i1' }, { status: 201 }));
    });
    await callSos();
    await waitFor(() => getByText(web('guest_ride.sos_started')));
    expect(server.posts('/functions/v1/broadcast-emergency')).toHaveLength(0);
    const [report] = server.posts('/rest/v1/incident_reports') as { type: string; ride_id: string }[];
    expect(report).toMatchObject({ type: 'sos', ride_id: RIDE_ID });
  });

  it('says so when it could not be registered', async () => {
    await open({ status: 'in_progress' }, (s) => {
      s.backend.onPath('/rest/v1/incident_reports', () => json({ message: 'no' }, { status: 500 }));
    });
    await callSos();
    await waitFor(() => getByText(web('guest_ride.sos_failed')));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(web('guest_ride.sos_failed'));
  });
});
