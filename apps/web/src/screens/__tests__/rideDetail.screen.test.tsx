// The detail of a past ride (/rides/[id]): who travelled, and a way out when something fails
// (TG-10, TG-18).
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_USER_ID = '55555555-5555-4555-8555-555555555555';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: RIDE_ID }),
  usePathname: () => `/rides/${RIDE_ID}`,
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import RideDetailPage from '@/app/rides/[id]/page';
import { wasRideSharedByRider } from '@/lib/rideShare';
import { travelerTexts } from '@/__tests__/helpers/travelerWords';

const web = (key: string, options = {}) => tr(key, { ns: 'web', ...options });
const rider = (key: string, options = {}) => tr(key, { ns: 'rider', ...options });

let backend: FakeSupabase;
let ride: Record<string, unknown>;
/** The read of the ride: its answer, held back or failed when the test says so. */
let read: () => Promise<'down' | void> | void;

beforeEach(async () => {
  ride = {
    id: RIDE_ID, customer_id: RIDER_ID, driver_id: '22222222-2222-4222-8222-222222222222', status: 'completed',
    service_type: 'moto_standard', ride_mode: 'passenger', payment_method: 'tricicoin', requester_rides_along: true,
    pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional', pickup_notes: 'Portal azul',
    estimated_fare_cup: 1250, estimated_fare_trc: 1250, final_fare_cup: 1250, final_fare_trc: 1250, discount_amount_cup: 0, tip_amount: 0,
    estimated_distance_m: 2600, estimated_duration_s: 900, surge_multiplier: 1, wait_time_charge_cup: 0,
    created_at: '2026-12-22T18:00:00Z', completed_at: '2026-12-22T18:30:00Z', is_scheduled: false, scheduled_at: null,
  };
  read = () => undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ key: 'guest_rides_enabled', value: true }]));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 312 }]));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () => json({ driver_name: 'Carlos Pérez', driver_avatar_url: null, driver_rating: 4.8 }));
  backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) => restRowsResponse(req, ride.requester_rides_along === false ? [{ passenger_name: 'María', passenger_display_name: 'María' }] : []));
  backend.onPath('/rest/v1/rides', async (req) => ((await read()) === 'down' ? json({ message: 'down' }, { status: 503 }) : restRowsResponse(req, [ride])));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});
afterEach(() => vi.unstubAllGlobals());

const open = async () => { await renderScreen(RideDetailPage); await waitFor(() => expect(screenText()).toContain('El Capitolio')); };

describe('web /rides/[id]', () => {
  it.each([['on', true], ['off', false]])('names who travelled, and asks about their ride and not about the requester’s, with new guest rides %s', async (_, enabled) => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ key: 'guest_rides_enabled', value: enabled }]));
    ride.requester_rides_along = false;
    await open();
    await waitFor(() => expect(screenText()).toContain(web('guest_ride.ride_for', { name: 'María' })));
    await waitFor(() => expect(screenText()).toContain(web('guest_ride.rate_question', { name: 'María', driver: 'Carlos' })));
    expect(screenText()).not.toContain(rider('ride.rate_driver_named', { name: 'Carlos' }));
  });

  it.each(['es', 'en', 'pt'] as const)('of a ride for someone else, nothing says that whoever booked it traveled, nor the tip (%s)', async (lng) => {
    ride.requester_rides_along = false;
    await act(async () => { await i18n.changeLanguage(lng); });
    try {
      await open();
      await waitFor(() => expect(screenText()).toContain(i18n.t('guest_ride.rate_question', { ns: 'web', lng, name: 'María', driver: 'Carlos' })));
      expect(screenText()).toContain(i18n.t('ride.tip_subtitle', { ns: 'web', lng }));
      expect(travelerTexts(lng)).toEqual([]);
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });

  // The driver can open one too, and the notice brings the rider here (TG-496).
  it.each([[RIDER_ID, 'dispute.your_dispute', 'dispute.title'], [DRIVER_USER_ID, 'dispute.title', 'dispute.your_dispute']])(
    'a dispute opened by %s is called what it is', async (opened_by, name, other) => {
      backend.onPath('/rest/v1/ride_disputes', () => json({ id: 'd1', ride_id: RIDE_ID, opened_by, status: 'open', reason: 'wrong_fare' }));
      await open();
      await waitFor(() => expect(screenText()).toContain(rider(name)));
      expect(screenText()).not.toContain(rider(other));
    });

  // The app's detail has it too (TG-18). The link of a ride that ended only says that it ended.
  it.each([['in_progress', 1], ['completed', 0], ['canceled', 0]])('sends the link and the code of a delivery to whoever receives it, in %s: %d button', async (status, buttons) => {
    Object.assign(ride, { status, ride_mode: 'cargo', share_token: 'a1b2c3d4e5f6a1b2c3d4e5f6' });
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{ ride_id: RIDE_ID, recipient_name: 'Ana Pérez', delivery_otp: '4821' }]));
    const share = vi.fn(async (_data: ShareData) => undefined);
    vi.stubGlobal('navigator', { share });
    await open();
    await waitFor(() => expect(screenText()).toContain('Ana Pérez'));
    const found = queryAllButtons(web('track.delivery_share_link_and_code'));
    expect(found).toHaveLength(buttons);
    if (!found[0]) return;
    await press(found[0]);
    expect(share.mock.calls[0]![0].text).toMatch(/track\/share\/a1b2c3d4e5f6a1b2c3d4e5f6[^]*4821/);
    // «Dejar de compartir» of /track/[id] and of Seguridad knows it by this.
    expect(wasRideSharedByRider(RIDE_ID)).toBe(true);
  });

  // The link of an open page can be revoked or replaced in another tab or on another device (cross-review P2).
  describe('the link of a delivery that changed after the page opened', () => {
    const OLD = 'a1b2c3d4e5f6a1b2c3d4e5f6';
    const NEW = 'ffffffffffffffffffffffff';
    const share = vi.fn(async (_data: ShareData) => undefined);
    const buttons = () => queryAllButtons(web('track.delivery_share_link_and_code'));
    const comesBack = (target: EventTarget, name: string) => act(async () => { target.dispatchEvent(new Event(name)); });
    beforeEach(async () => {
      localStorage.clear(); // a test before this one shared this same ride
      share.mockClear();
      vi.stubGlobal('navigator', { share });
      Object.assign(ride, { status: 'in_progress', completed_at: null, ride_mode: 'cargo', share_token: OLD });
      backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{ ride_id: RIDE_ID, recipient_name: 'Ana Pérez', delivery_otp: '4821' }]));
      await open();
      await waitFor(() => expect(buttons()).toHaveLength(1));
    });

    it.each([['the tab', document, 'visibilitychange'], ['the connection', window, 'online']] as const)('revoked: back on %s, its button is gone', async (_what, target, name) => {
      ride.share_token = null;
      await comesBack(target, name);
      await waitFor(() => expect(buttons()).toHaveLength(0));
      expect(screenText()).toContain('4821');
    });

    it('revoked and nothing read since: the tap sends nothing, and says what is left to do', async () => {
      ride.share_token = null;
      await press(buttons()[0]!);
      await waitFor(() => expect(screenText()).toContain(web('track.delivery_share_failed')));
      expect(share).not.toHaveBeenCalled();
      expect(wasRideSharedByRider(RIDE_ID)).toBe(false);
    });

    it('replaced: the tap sends the one the ride has now', async () => {
      ride.share_token = NEW;
      await press(buttons()[0]!);
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
      expect(share.mock.calls[0]![0].text).toMatch(new RegExp(`track/share/${NEW}[^]*4821`));
      expect(share.mock.calls[0]![0].text).not.toContain(OLD);
    });

    it('nobody can say whether it still opens: the tap sends nothing', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      read = async () => 'down' as const;
      await comesBack(document, 'visibilitychange');
      expect(buttons()).toHaveLength(1);
      await press(buttons()[0]!);
      await waitFor(() => expect(screenText()).toContain(web('track.delivery_share_failed')));
      expect(share).not.toHaveBeenCalled();
    });
  });

  // The server sends the two apart to whoever receives a shipment of a business (00844).
  it.each([['a shipment of a business', () => json(true), 0], ['a delivery of any company', () => json(false), 1],
    ['a delivery nobody could ask about', () => json({ message: 'down' }, { status: 503 }), 0]])('%s: its code shows, and the button only when the two may go together', async (_what, answer, buttons) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    Object.assign(ride, { status: 'in_progress', ride_mode: 'cargo', payment_method: 'corporate', corporate_account_id: 'c1', share_token: 'a1b2c3d4e5f6a1b2c3d4e5f6' });
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{ ride_id: RIDE_ID, recipient_name: 'Ana Pérez', delivery_otp: '4821' }]));
    backend.onPath('/rest/v1/rpc/is_business_shipment', answer);
    await open();
    await waitFor(() => expect(screenText()).toContain('4821'));
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('is_business_shipment'))).toBe(true));
    await flush();
    expect(queryAllButtons(web('track.delivery_share_link_and_code'))).toHaveLength(buttons);
  });

  it('shows what the driver was told about the pickup', async () => {
    await open();
    expect(screenText()).toContain('Portal azul');
  });

  it('shows nothing of the first account to the one that signs in after it', async () => {
    await open();
    read = () => new Promise(() => undefined);
    await act(async () => { await backend.signIn({ id: '99999999-1111-4111-8111-111111111111' }); });
    await flush();
    expect(screenText()).not.toContain('El Capitolio');
    expect(screenText()).not.toContain('Carlos');
  });

  it('says that the ride did not load and reads it again', async () => {
    read = async () => 'down' as const;
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(web('ride_detail.error_loading')));
    read = () => undefined;
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain('El Capitolio'));
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('does not offer to try again a ride that does not exist', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(screenText()).toContain(rider('ride.not_found')));
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  });

  it('says next to its button that the receipt could not be made, without a browser alert', async () => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    vi.stubGlobal('open', () => null);
    await open();
    read = async () => 'down' as const;
    await press(getButton(web('track.receipt_download')));
    await waitFor(() => expect(screenText()).toContain(web('track.receipt_error')));
    expect(alert).not.toHaveBeenCalled();
    // The next try starts clean.
    let answer!: (how: 'down') => void;
    read = () => new Promise((resolve) => { answer = resolve; });
    await press(getButton(web('track.receipt_download')));
    expect(screenText()).not.toContain(web('track.receipt_error'));
    answer('down');
    await flush();
  });
});
