// ============================================================
// The ride on the web (TG-131): /track/[id], its detail /rides/[id] and its chat.
//
// - Canceling asks why, as the app's sheet, and sends that reason. It used the
//   browser's confirm() and always sent 'rider_canceled'.
// - The rating names the driver's user, not the driver's profile, says when it
//   failed, and is also on the ride detail.
// - The minutes say what they are: none while nobody accepted.
// - The chat of a ride that ended has no field to write in.
//
// The real pages and services, against a fake backend. The map is left out.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { advance, cleanupScreens, flush, getButton, getByText, isDisabled, press, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_PROFILE_ID = '22222222-2222-4222-8222-222222222222';
const DRIVER_USER_ID = '55555555-5555-4555-8555-555555555555';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333', rideId: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
// Nine minutes from the driver to wherever the page asks.
vi.mock('@tricigo/utils', async (original) => ({ ...(await original<object>()), fetchRoute: async () => ({ coordinates: [], distance_m: 2000, duration_s: 540 }) }));

const events = vi.hoisted(() => ({ trackRideCanceled: vi.fn(), trackRideRated: vi.fn() }));
vi.mock('@/lib/rideEvents', () => events);

import TrackRidePage from '@/app/track/[id]/page';
import RideDetailPage from '@/app/rides/[id]/page';
import DisputePage from '@/app/rides/[id]/dispute/page';
import LostItemPage from '@/app/rides/[id]/lost-item/page';
import ChatPage from '@/app/chat/[rideId]/page';
import { forgetRideShared } from '@/lib/rideShare';

vi.setConfig({ testTimeout: 20_000 });

const rider = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'rider', ...vars });
const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });

function ride(extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: DRIVER_PROFILE_ID,
    status: 'driver_en_route',
    service_type: 'moto_standard',
    ride_mode: 'passenger',
    payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.1437,
    dropoff_lng: -82.3816,
    estimated_fare_cup: 1250,
    estimated_fare_trc: 1250,
    discount_amount_cup: 0,
    estimated_distance_m: 2600,
    estimated_duration_s: 1380,
    surge_multiplier: 1,
    created_at: new Date().toISOString(),
    canceled_at: null,
    share_token: null,
    is_scheduled: false,
    scheduled_at: null,
    ...extra,
  };
}

const COMPLETED = { status: 'completed', final_fare_cup: 1250, completed_at: '2026-12-08T15:30:00Z' };

let backend: FakeSupabase;
let row: Record<string, unknown>;
let reviews: Record<string, unknown>[];

function calls(prefix: string, method = 'POST') {
  return backend.requests.filter((r) => r.method === method && r.path.startsWith(prefix));
}

/** Pick a radio by the text of its label. */
async function pick(label: string) {
  const input = getByText(label).closest('label')!.querySelector('input')!;
  await act(async () => { input.click(); });
}

beforeEach(async () => {
  // jsdom has no layout: the chat scrolls to its last message.
  Element.prototype.scrollIntoView = () => undefined;
  row = ride();
  reviews = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row]));
  backend.onPath('/rest/v1/reviews', (req) =>
    req.method === 'POST' ? json({ id: 'r1', ...(req.body as object) }, { status: 201 }) : restRowsResponse(req, reviews));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () =>
    json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 10 }]));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () => json({ driver_name: 'Carlos Pérez', driver_avatar_url: null, driver_rating: 4.8 }));
  backend.onPath('/rest/v1/rpc/preview_cancellation_rating_impact', () =>
    json([{ rating_penalized: true, is_grace: false, cancel_count_24h: 1, rating_value: 3, stars_before: 4.8, stars_after: 4.5 }]));
  backend.onPath('/rest/v1/rpc/cancel_ride', () => {
    row = { ...row, status: 'canceled', canceled_at: new Date().toISOString() };
    return json({ success: true, rating_penalized: false });
  });
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('canceling on /track/[id]', () => {
  async function openDialog(button = rider('ride.cancel_ride')) {
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(button)));
  }

  it('asks why, says what it does to the rating and sends the reason picked', async () => {
    await openDialog();
    expect(screenText()).toContain(rider('ride.cancel_reason_label'));
    expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(true);

    await pick(rider('ride.cancel_reason_changed_plans'));
    await waitFor(() => expect(screenText()).toContain(rider('ride.cancel_rating_drop')));
    expect(screenText()).toContain('★ 4.8 → ★ 4.5');

    // Feeling unsafe never lowers the rating (00486).
    await pick(rider('ride.cancel_reason_safety'));
    expect(screenText()).toContain(rider('ride.cancel_no_penalty_safety'));
    expect(screenText()).not.toContain(rider('ride.cancel_rating_drop'));

    await press(getButton(rider('ride.cancel_confirm')));
    expect(calls('/rest/v1/rpc/cancel_ride').map((r) => r.body)).toEqual([{ p_ride_id: RIDE_ID, p_reason: 'safety', p_expected_status: 'driver_en_route',
      p_expected_driver_id: DRIVER_PROFILE_ID, p_expected_driver_redispatch_at: null }]);
    await waitFor(() => expect(events.trackRideCanceled.mock.calls.map((c) => c.slice(0, 2))).toEqual([[RIDE_ID, 'safety']]));
    // The page shows the canceled ride at once, and says so a single time.
    await waitFor(() => expect(queryAllByText(web('track.canceled'))).toHaveLength(1));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('cancels only with the impact that was read: another one is shown and asked again (TG-507)', async () => {
    const checked = '/rest/v1/rpc/cancel_ride_with_impact';
    const drop = { rating_penalized: true, is_grace: false, cancel_count_24h: 1, rating_value: 3, stars_before: 4.8, stars_after: 4.5 };
    backend.onPath('/rest/v1/rpc/preview_cancellation_rating_impact', () => json([{ rating_penalized: false, stars_before: 4.8, stars_after: 4.8 }]));
    let sent = 0;
    backend.onPath(checked, () => {
      if (++sent === 1) return json({ error: 'ride_cancel_impact_changed', ...drop });
      row = { ...row, status: 'canceled', canceled_at: new Date().toISOString() };
      return json({ success: true, ...drop });
    });
    await openDialog();
    await pick(rider('ride.cancel_reason_other'));
    await waitFor(() => expect(screenText()).toContain(rider('ride.cancel_no_penalty')));
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(screenText()).toContain(rider('ride.cancel_impact_changed_drop')));
    expect(screenText()).toContain('★ 4.8 → ★ 4.5');
    expect(events.trackRideCanceled).not.toHaveBeenCalled();

    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(calls(checked).map((r) => (r.body as { p_expected_penalized: boolean }).p_expected_penalized)).toEqual([false, true]);
    expect(events.trackRideCanceled).toHaveBeenCalledTimes(1);
  });

  const missingRpc = (name: string) => () => json({ code: 'PGRST202',
    message: `Could not find the function public.${name}(p_ride_id) in the schema cache` }, { status: 404 });

  // Without a verdict nothing says that it is free, and the ride can still be canceled.
  it.each([
    ['is missing', missingRpc('preview_cancellation_rating_impact')],
    ['is empty', () => json(null)],
    ['has no verdict', () => json([{ stars_before: 4.8 }])],
  ])('when the preview %s, says that the impact is unknown and cancels with one confirmation', async (_name, answer) => {
    for (const withMigration of [false, true]) {
      row = ride();
      backend.requests.length = 0;
      backend.onPath('/rest/v1/rpc/preview_cancellation_rating_impact', answer);
      if (!withMigration) backend.onPath('/rest/v1/rpc/cancel_ride_with_impact', missingRpc('cancel_ride_with_impact'));
      await openDialog();
      await pick(rider('ride.cancel_reason_other'));
      await waitFor(() => expect(screenText()).toContain(rider('ride.cancel_impact_unknown')));
      expect(screenText()).not.toContain(rider('ride.cancel_no_penalty'));
      await press(getButton(rider('ride.cancel_confirm')));
      await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
      expect(calls('/rest/v1/rpc/cancel_ride').map((r) => [r.path, (r.body as { p_expected_status: string }).p_expected_status]))
        .toEqual([['/rest/v1/rpc/cancel_ride', 'driver_en_route']]);
      await cleanupScreens();
    }
  });

  it('knows that it canceled when the answer was lost, and does not say what it did to the rating (TG-507)', async () => {
    backend.onPath('/rest/v1/rpc/cancel_ride_with_impact', () => {
      row = { ...row, status: 'canceled', canceled_by: RIDER_ID, canceled_at: new Date().toISOString() };
      throw new TypeError('Failed to fetch');
    });
    await openDialog();
    await pick(rider('ride.cancel_reason_other'));
    await waitFor(() => expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(false));
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(calls('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
    expect(events.trackRideCanceled.mock.calls).toEqual([[RIDE_ID, 'other', 'unknown']]);
  });

  it('says that it does not know when the ride could not be read either', async () => {
    await openDialog();
    await pick(rider('ride.cancel_reason_other'));
    await waitFor(() => expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(false));
    backend.onPath('/rest/v1/rpc/cancel_ride_with_impact', () => { throw new TypeError('Failed to fetch'); });
    backend.onPath('/rest/v1/rides', () => { throw new TypeError('Failed to fetch'); });
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(screenText()).toContain(rider('ride.cancel_unconfirmed')));
    expect(screenText()).not.toContain(web('track.cancel_failed'));
    expect(calls('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
    expect(events.trackRideCanceled).not.toHaveBeenCalled();
  });

  it('during the trip asks the same, and says what it does to the rating (TG-18)', async () => {
    row = ride({ status: 'in_progress' });
    await openDialog();
    expect(screenText()).not.toContain(rider('ride.cancel_driver_coming'));
    expect(screenText()).not.toContain(rider('ride.cancel_driver_waiting'));
    await pick(rider('ride.cancel_reason_changed_plans'));
    await waitFor(() => expect(screenText()).toContain('★ 4.8 → ★ 4.5'));
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(calls('/rest/v1/rpc/cancel_ride')[0]?.body).toMatchObject({ p_reason: 'changed_plans', p_expected_status: 'in_progress', p_expected_penalized: true });
  });

  it('does not blame the connection when the parcel of a business is on board', async () => {
    row = ride({ status: 'in_progress', ride_mode: 'cargo' });
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ error: 'parcel_on_board', status: 'in_progress' }));
    await openDialog(rider('delivery_trip.cancel'));
    await pick(rider('ride.cancel_reason_other'));
    await waitFor(() => expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(false));
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(screenText()).toContain(web('business_shipment.error.picked_up')));
    expect(screenText()).not.toContain(web('track.cancel_failed'));
    expect(events.trackRideCanceled).not.toHaveBeenCalled();
  });

  it.each([[true, 0], [false, 1]])('the link and the code of a delivery do not go together when it is of a business (%s)', async (business, buttons) => {
    row = ride({ status: 'in_progress', ride_mode: 'cargo', payment_method: 'corporate', corporate_account_id: 'c1', share_token: 'a1b2c3d4e5f6a1b2c3d4e5f6' });
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () => json([{ ride_id: RIDE_ID, recipient_name: 'Ana Pérez', delivery_otp: '4821' }]));
    backend.onPath('/rest/v1/rpc/is_business_shipment', () => json(business));
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('4821'));
    await waitFor(() => expect(queryAllButtons(web('track.delivery_share_link_and_code'))).toHaveLength(buttons));
    await flush();
    expect(queryAllButtons(web('track.delivery_share_link_and_code'))).toHaveLength(buttons);
  });

  it.each(['arrived_at_destination', 'completed'])('is not offered in %s', async (status) => {
    row = ride({ status });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'));
    await flush();
    expect(queryAllButtons(rider('ride.cancel_ride'))).toHaveLength(0);
  });

  it('«Cambiar a Moto» takes the payment of the ride to /book, whatever Settings says', async () => {
    sessionStorage.clear();
    row = ride({ status: 'searching', driver_id: null, service_type: 'moto_deportiva', payment_method: 'mixed', wallet_ratio: 0.3,
      created_at: new Date(Date.now() - 150_000).toISOString() });
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(web('moto_deportiva.fallback_cta'))));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/book'));
    expect(JSON.parse(sessionStorage.getItem('tricigo_book_draft')!)).toMatchObject({ serviceType: 'moto_standard', paymentMethod: 'mixed', walletRatio: 0.3 });
  });

  it('while searching only asks to confirm', async () => {
    row = ride({ status: 'searching', driver_id: null });
    await openDialog();
    expect(screenText()).toContain(rider('ride.cancel_search_msg'));
    expect(screenText()).not.toContain(rider('ride.cancel_reason_label'));
    await press(getButton(rider('ride.cancel_search_confirm')));
    expect(calls('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
  });

  it('stays open and says so when the server could not cancel', async () => {
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ message: 'boom' }, { status: 500 }));
    await openDialog();
    await pick(rider('ride.cancel_reason_other'));
    await waitFor(() => expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(false));
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(screenText()).toContain(web('track.cancel_failed')));
    // It reads the impact again before the next try.
    await waitFor(() => expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(false));
    expect(events.trackRideCanceled).not.toHaveBeenCalled();
  });

  it('a ride somebody else already closed is not a failure', async () => {
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ error: 'ride_already_closed', status: 'canceled' }));
    await openDialog();
    await pick(rider('ride.cancel_reason_other'));
    await waitFor(() => expect(isDisabled(getButton(rider('ride.cancel_confirm')))).toBe(false));
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(screenText()).not.toContain(web('track.cancel_failed'));
    // This rider did not cancel it.
    expect(events.trackRideCanceled).not.toHaveBeenCalled();
  });
});

describe('/track/[id], before and after a driver accepts', () => {
  it('shows no minutes and no fare split', async () => {
    row = ride({ status: 'searching', driver_id: null, payment_method: 'tricicoin' });
    await renderScreen(TrackRidePage);
    await waitFor(() => getButton(rider('ride.cancel_ride')));
    expect(screenText()).not.toMatch(/~\d+ min/);
    expect(screenText()).not.toContain('Dividir tarifa');
  });

  it.each([
    ['driver_en_route', 'track.eta_pickup'],
    ['in_progress', 'track.eta_dropoff'],
  ])('with the driver on the map (%s), the minutes say to where', async (status, key) => {
    row = ride({ status });
    backend.onPath('/rest/v1/rpc/get_driver_position', () =>
      json([{ latitude: 23.12, longitude: -82.37, heading: 0, speed: 5, age_s: 2, recorded_at: new Date().toISOString() }]));
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web(key, { min: 9 })));
  });

  it('offers the split once there is a driver', async () => {
    row = ride({ status: 'accepted', payment_method: 'tricicoin' });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Dividir tarifa'));
  });
});

describe('sharing the ride', () => {
  const TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6';
  const URL_SHARED = `https://tricigo.com/track/share/${TOKEN}`;
  function browser(share: unknown, writeText: unknown) {
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: writeText ? { writeText } : undefined, configurable: true });
  }
  beforeEach(() => {
    row = ride({ share_token: TOKEN });
    // The browser remembers a share, also between tests.
    forgetRideShared(RIDE_ID);
  });
  afterEach(() => browser(undefined, undefined));

  it('opens the share sheet of the phone', async () => {
    const share = vi.fn(async () => undefined);
    browser(share, undefined);
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(web('track.share_ride'))));
    expect(share).toHaveBeenCalledWith({ title: 'TriciGo', text: expect.stringContaining(URL_SHARED) });
  });

  it('leaves the link on screen when the browser refuses both (Safari)', async () => {
    const refuse = async () => { throw new DOMException('no gesture', 'NotAllowedError'); };
    browser(refuse, refuse);
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(web('track.share_ride'))));
    await waitFor(() => getByText(URL_SHARED));
  });

  it('that link can be revoked without trusted contacts, and leaves the screen', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'PATCH') row = { ...row, ...(req.body as object) };
      return restRowsResponse(req, [row]);
    });
    const refuse = async () => { throw new DOMException('no gesture', 'NotAllowedError'); };
    browser(refuse, refuse);
    await renderScreen(TrackRidePage);
    const shareButton = await waitFor(() => getButton(web('track.share_ride')));
    // Nobody has the link yet.
    expect(queryAllButtons(web('track.stop_sharing'))).toHaveLength(0);
    await press(shareButton);
    await waitFor(() => getByText(URL_SHARED));

    await press(await waitFor(() => getButton(web('track.stop_sharing'))));
    await waitFor(() => expect(calls('/rest/v1/rides', 'PATCH').map((r) => r.body))
      .toEqual([{ share_token: null, share_token_expires_at: null }]));
    await waitFor(() => expect(queryAllByText(URL_SHARED)).toHaveLength(0));
    expect(queryAllButtons(web('track.stop_sharing'))).toHaveLength(0);
  });
});

describe('the panel on a phone', () => {
  it('its handle opens it to the top and back', async () => {
    await renderScreen(TrackRidePage);
    const handle = await waitFor(() => getButton(web('track.panel_expand')));
    const panel = document.querySelector('.track-panel')!;
    expect(panel.getAttribute('data-snap')).toBe('half');
    await press(handle);
    expect(panel.getAttribute('data-snap')).toBe('full');
    await press(getButton(web('track.panel_collapse')));
    expect(panel.getAttribute('data-snap')).toBe('half');
  });
});

describe.each([
  ['/track/[id]', TrackRidePage],
  ['/rides/[id]', RideDetailPage],
])('rating the driver on %s', (_route, Page) => {
  it('rates the user who drove', async () => {
    row = ride(COMPLETED);
    await renderScreen(Page);
    await press(await waitFor(() => getButton('5 estrellas')));
    await press(getButton(rider('ride.submit_review')));
    await waitFor(() => expect(screenText()).toContain(rider('ride.review_thanks')));
    expect(calls('/rest/v1/reviews')[0]!.body).toMatchObject({
      ride_id: RIDE_ID, reviewer_id: RIDER_ID, reviewee_id: DRIVER_USER_ID, rating: 5,
    });
    expect(events.trackRideRated.mock.calls).toEqual([[RIDE_ID, 5]]);
  });

  it('is not offered twice', async () => {
    row = ride(COMPLETED);
    reviews = [{ id: 'r0', ride_id: RIDE_ID, reviewer_id: RIDER_ID, rating: 4 }];
    await renderScreen(Page);
    await waitFor(() => expect(calls('/rest/v1/reviews', 'GET').length).toBeGreaterThan(0));
    await waitFor(() => expect(screenText()).toContain('Carlos Pérez'));
    expect(queryAllButtons(rider('ride.submit_review'))).toHaveLength(0);
  });

  it('says when it could not be sent', async () => {
    row = ride(COMPLETED);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    backend.onPath('/rest/v1/reviews', (req) =>
      req.method === 'POST' ? json({ code: '23503', message: 'fk' }, { status: 409 }) : restRowsResponse(req, []));
    await renderScreen(Page);
    await press(await waitFor(() => getButton('5 estrellas')));
    await press(getButton(rider('ride.submit_review')));
    await waitFor(() => expect(screenText()).toContain(tr('errors.review_submit_failed')));
    expect(events.trackRideRated).not.toHaveBeenCalled();
  });

  // A failed read is not a rating: it used to hide the form until the page was
  // opened again (review of #1432, R1-01).
  describe('when asking for an earlier rating fails', () => {
    let down: boolean;
    beforeEach(() => {
      down = true;
      row = ride(COMPLETED);
      backend.onPath('/rest/v1/reviews', (req) => {
        if (req.method === 'POST') return json({ id: 'r1', ...(req.body as object) }, { status: 201 });
        return down ? json({ code: '57014', message: 'timeout' }, { status: 500 }) : restRowsResponse(req, reviews);
      });
    });

    const failed = () => waitFor(() => expect(screenText()).toContain(rider('ride.review_check_failed')));

    it.each([
      ['the connection comes back', () => { window.dispatchEvent(new Event('online')); }],
      ['the tab comes back', () => { document.dispatchEvent(new Event('visibilitychange')); }],
      ['the person retries', () => { getButton(tr('retry')).click(); }],
    ])('offers the form once %s', async (_when, comeBack) => {
      await renderScreen(Page);
      await failed();
      expect(queryAllButtons(rider('ride.submit_review'))).toHaveLength(0);

      down = false;
      await act(async () => { comeBack(); });
      await press(await waitFor(() => getButton('5 estrellas')));
      expect(screenText()).not.toContain(rider('ride.review_check_failed'));
      await press(getButton(rider('ride.submit_review')));
      await waitFor(() => expect(screenText()).toContain(rider('ride.review_thanks')));
      expect(calls('/rest/v1/reviews')).toHaveLength(1);
    });

    it('keeps saying so while it fails, and can be retried again', async () => {
      await renderScreen(Page);
      await failed();
      const before = calls('/rest/v1/reviews', 'GET').length;
      await press(getButton(tr('retry')));
      await waitFor(() => expect(calls('/rest/v1/reviews', 'GET').length).toBeGreaterThan(before));
      await waitFor(() => expect(isDisabled(getButton(tr('retry')))).toBe(false));
      await failed();
    });

    it('offers nothing when the answer is that it was rated', async () => {
      reviews = [{ id: 'r0', ride_id: RIDE_ID, reviewer_id: RIDER_ID, rating: 4 }];
      await renderScreen(Page);
      await failed();
      down = false;
      await act(async () => { window.dispatchEvent(new Event('online')); });
      await waitFor(() => expect(screenText()).not.toContain(rider('ride.review_check_failed')));
      expect(queryAllButtons(rider('ride.submit_review'))).toHaveLength(0);
    });
  });

  it('comes back when it was who drove that could not be read', async () => {
    row = ride(COMPLETED);
    let down = true;
    const driver = () => (down
      ? json({ code: '57014', message: 'timeout' }, { status: 500 })
      : json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 10 }]));
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', driver);
    backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'));
    expect(queryAllButtons(rider('ride.submit_review'))).toHaveLength(0);

    down = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => getButton(rider('ride.submit_review')));
    expect(screenText()).toContain('Carlos Pérez');
  });
});

describe('/rides/[id] of a ride older than a day', () => {
  it('names the driver, offers the rating and links to its messages', async () => {
    row = ride(COMPLETED);
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([]));
    backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json([{ driver_user_id: DRIVER_USER_ID, driver_display_name: 'Carlos P.' }]));
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(screenText()).toContain('Carlos P.'));
    await waitFor(() => getButton(rider('ride.submit_review')));
    expect(document.querySelector(`a[href="/chat/${RIDE_ID}"]`)).not.toBeNull();
  });
});

describe('/chat/[rideId]', () => {
  it('of a ride that ended says it closed and has no field', async () => {
    row = ride(COMPLETED);
    await renderScreen(ChatPage);
    await waitFor(() => expect(screenText()).toContain(rider('chat.closed')));
    await waitFor(() => expect(screenText()).toContain(rider('chat.no_messages_closed')));
    expect(document.querySelector('form')).toBeNull();
    expect(document.querySelector(`a[href="/rides/${RIDE_ID}"]`)).not.toBeNull();
  });

  it('of an active ride keeps the field', async () => {
    await renderScreen(ChatPage);
    await waitFor(() => expect(document.querySelector(`a[href="/track/${RIDE_ID}"]`)).not.toBeNull());
    expect(document.querySelector('form')).not.toBeNull();
    expect(screenText()).not.toContain(rider('chat.closed'));
  });
});

describe.each([
  ['dispute', DisputePage],
  ['lost-item', LostItemPage],
])('/rides/[id]/%s while the form is off', (_route, Page) => {
  it('offers WhatsApp with the code of the ride', async () => {
    await renderScreen(Page);
    const link = await waitFor(() => getByText(rider('dispute.whatsapp_cta')).closest('a')!);
    const url = new URL(link.href);
    expect(url.hostname).toBe('wa.me');
    expect(url.searchParams.get('text')).toContain('33333333');
  });
});


describe('TG-65 redispatch on tracking', () => {
  const oldAt = '2026-12-12T18:00:00.000Z';
  const newAt = '2026-12-12T18:01:00.000Z';
  const returnedSearch = () => ride({ status: 'searching', driver_id: null,
    updated_at: newAt, driver_redispatch_at: newAt, estimated_fare_cup: 1500, estimated_fare_trc: 1500 });
  it('recovers the persistent notice on reload, keeps the price and offers cancel', async () => {
    row = returnedSearch();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(rider('ride.driver_redispatch_notice')));
    expect(screenText()).toContain('1,500');
    expect(getButton(rider('ride.cancel_ride'))).toBeTruthy();
    expect(screenText()).not.toContain('Carlos Pérez');
    expect(queryAllByText(web('track.canceled'))).toHaveLength(0);
  });
  it('sends the old dialog tuple, refreshes on conflict, then requires a new confirmation', async () => {
    row = ride({ updated_at: oldAt });
    events.trackRideCanceled.mockClear();
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(rider('ride.cancel_ride'))));
    await pick(rider('ride.cancel_reason_safety'));
    row = returnedSearch();
    backend.onPath('/rest/v1/rpc/cancel_ride', (req) => {
      const b = req.body as Record<string, unknown>;
      if (b.p_expected_driver_id === DRIVER_PROFILE_ID) return json({ error: 'ride_cancel_version_changed',
        status: 'searching', driver_id: null, driver_redispatch_at: newAt, redispatched: true });
      row = { ...row, status: 'canceled', driver_redispatch_at: null, updated_at: '2026-12-12T18:02:00Z' };
      return json({ success: true, rating_penalized: false, fee_cup: 0 });
    });
    await press(getButton(rider('ride.cancel_confirm')));
    await waitFor(() => expect(screenText()).toContain(rider('ride.driver_redispatch_notice')));
    expect(calls('/rest/v1/rpc/cancel_ride')[0]?.body).toMatchObject({
      p_expected_status: 'driver_en_route', p_expected_driver_id: DRIVER_PROFILE_ID, p_expected_driver_redispatch_at: null });
    expect(events.trackRideCanceled).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(web('track.cancel_moved_on'));
    expect(calls('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
    await press(getButton(web('track.cancel_ask_again')));
    await press(getButton(rider('ride.cancel_search_confirm')));
    expect(calls('/rest/v1/rpc/cancel_ride')[1]?.body).toMatchObject({
      p_expected_status: 'searching', p_expected_driver_id: null, p_expected_driver_redispatch_at: newAt });
    await waitFor(() => expect(queryAllByText(web('track.canceled'))).toHaveLength(1));
  });
  it('does not label an ordinary search as a driver cancellation', async () => {
    row = ride({ status: 'searching', driver_id: null }); await renderScreen(TrackRidePage);
    await waitFor(() => getButton(rider('ride.cancel_ride')));
    expect(screenText()).not.toContain(rider('ride.driver_redispatch_notice'));
  });
});


it('TG-65 polling ignores a late old assignment after the new unassigned search', async () => {
  vi.useFakeTimers();
  row = ride({ updated_at: '2026-12-12T18:00:00Z', estimated_fare_cup: 1500, estimated_fare_trc: 1500 });
  await renderScreen(TrackRidePage);
  await press(getButton(rider('ride.cancel_ride')));
  const oldRow = row;
  let give!: () => void; let queries = 0;
  backend.onPath('/rest/v1/rides', req => {
    if (++queries === 1) return new Promise<Response>(resolve => { give = () => resolve(restRowsResponse(req, [oldRow])); });
    return restRowsResponse(req, [row]);
  });
  await advance(3100);
  row = ride({ status: 'searching', driver_id: null, updated_at: '2026-12-12T18:01:00Z',
    driver_redispatch_at: '2026-12-12T18:01:00Z', estimated_fare_cup: 1500, estimated_fare_trc: 1500 });
  await advance(3100);
  expect(screenText()).toContain(rider('ride.driver_redispatch_notice'));
  // The question was about the driver of before: it stays, and says that nothing was canceled.
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(web('track.cancel_moved_on'));
  expect(queryAllByText(rider('ride.cancel_confirm'))).toHaveLength(0);
  give(); await flush();
  expect(screenText()).toContain(rider('ride.driver_redispatch_notice'));
  expect(screenText()).toContain('1,500');
  expect(screenText()).not.toContain('Carlos Pérez');
  expect(calls('/rest/v1/rpc/touch_searching_ride').length).toBeGreaterThan(0);
});


describe('TG-65 tracking a replacement without observing searching', () => {
  const oldAt = '2026-12-12T18:00:00.000001Z';
  const newAt = '2026-12-12T18:00:00.000002Z';
  const driverB = '66666666-6666-4666-8666-666666666666';

  async function pollReplacement(status: string, next: string, updated_at: string | undefined, driver_id = driverB) {
    vi.useFakeTimers();
    row = ride({ status, updated_at: oldAt });
    backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () => json({
      driver_name: row.driver_id === driverB ? 'Replacement driver' : 'Original driver',
      driver_avatar_url: null, driver_rating: 4.8,
    }));
    await renderScreen(TrackRidePage);
    expect(screenText()).toContain('Original driver');
    row = { ...row, status: next, driver_id, updated_at };
    await advance(3100);
  }

  it.each(['driver_en_route', 'arrived_at_pickup'])('shows B after %s even when the release was missed', async (status) => {
    await pollReplacement(status, 'accepted', newAt);
    expect(screenText()).toContain('Replacement driver');
    expect(screenText()).not.toContain('Original driver');
    expect(document.querySelector('.track-status-title')?.textContent).toBe(web('track.step_accepted'));
  });
  describe.each(['driver_en_route', 'arrived_at_pickup'])('replacement from %s', (status) => {
    it.each([oldAt, '2026-12-12T17:00:00Z', undefined, 'invalid'])('keeps A for an ambiguous/stale version %s', async (updated_at) => {
      await pollReplacement(status, 'accepted', updated_at);
      expect(screenText()).toContain('Original driver');
      expect(screenText()).not.toContain('Replacement driver');
      expect(document.querySelector('.track-status-title')?.textContent).toBe(web(
        status === 'driver_en_route' ? 'track.step_en_route' : 'track.step_arrived'));
    });
  });
  it.each([
    ['arrived_at_pickup', 'accepted', DRIVER_PROFILE_ID, 'track.step_arrived', false],
    ['in_progress', 'accepted', driverB, 'track.step_in_progress', false],
    ['arrived_at_destination', 'in_progress', driverB, 'track.step_at_destination', false],
    ['completed', 'accepted', driverB, 'track.step_completed', false],
    ['canceled', 'accepted', driverB, null, false],
    ['disputed', 'accepted', driverB, null, false],
    ['driver_en_route', 'searching', driverB, 'track.step_en_route', false],
    ['accepted', 'accepted', driverB, 'track.step_accepted', true],
    ['arrived_at_pickup', 'in_progress', driverB, 'track.step_in_progress', true],
  ] as const)('preserves the existing rule for %s to %s with %s', async (status, next, driver_id, step, accepted) => {
    await pollReplacement(status, next, newAt, driver_id);
    expect(screenText()).toContain(accepted ? 'Replacement driver' : 'Original driver');
    expect(screenText()).not.toContain(accepted ? 'Original driver' : 'Replacement driver');
    if (step) expect(document.querySelector('.track-status-title')?.textContent).toBe(web(step));
  });
});

// TG-160: the driver's arrival request on /track/[id], answered with its UUID (00783).
describe('the arrival request on /track/[id] (TG-160)', () => {
  const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
  const R = 'c0ffee00-1234-4abc-9def-0123456789ab';
  const ask = (target: 'pickup' | 'destination', extra: Record<string, unknown> = {}) => ride({
    status: target === 'pickup' ? 'driver_en_route' : 'in_progress', gps_override_requested_at: '2026-12-18T05:43:00Z',
    gps_override_confirmed_at: null, gps_check_distance_m: 260, gps_override_request_id: Q, gps_override_target: target,
    gps_override_rejection_id: null, gps_override_rejected_at: null, version: 10, ...extra,
  });
  const answers = () => calls('/rest/v1/rpc/rider_respond_driver_arrival');
  const card = () => document.querySelector('[data-testid="arrival-request-card"]');

  function serverAnswers() {
    backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', (req) => {
      const b = req.body as { p_request_id: string; p_confirm: boolean; p_reverses_rejection_id: string | null };
      if (b.p_request_id !== row.gps_override_request_id) return json({ error: 'request_changed' });
      if (b.p_confirm && (row.gps_override_rejection_id ?? null) !== b.p_reverses_rejection_id) return json({ error: 'refusal_changed' });
      const version = Number(row.version) + 1;
      row = b.p_confirm
        ? { ...row, gps_override_confirmed_at: '2026-12-18T05:44:00Z', version }
        : { ...row, gps_override_rejection_id: R, gps_override_rejected_at: '2026-12-18T05:43:25Z', version };
      return json({ request_id: b.p_request_id, target: row.gps_override_target, answer: b.p_confirm ? 'confirmed' : 'rejected',
        rejection_id: row.gps_override_rejection_id, confirmed_at: row.gps_override_confirmed_at ?? null,
        rejected_at: row.gps_override_rejected_at ?? null, ride_version: version });
    });
  }

  it('pickup: the yes names request Q and closes the card; arrival asks nothing more', async () => {
    row = ask('pickup');
    serverAnswers();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.gps_check_title')));
    await press(getButton(web('track.gps_check_yes')));
    await waitFor(() => expect(card()).toBeNull());
    expect(answers().map((r) => r.body)).toEqual([{ p_ride_id: RIDE_ID, p_request_id: Q, p_confirm: true, p_reverses_rejection_id: null }]);
    expect(calls('/rest/v1/rpc/rider_confirm_driver_arrival')).toHaveLength(0);
  });

  it('destination: a saved no is the server answer, and the yes reverses it by its UUID', async () => {
    row = ask('destination');
    serverAnswers();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.arrival_destination_title')));
    // The destination no is its own text, never the pickup's "No lo veo".
    expect(screenText()).not.toContain(web('track.gps_check_no'));
    await press(getButton(web('track.arrival_destination_no')));
    await waitFor(() => expect(screenText()).toContain(web('track.arrival_refusal_saved_destination')));
    await press(getButton(web('track.arrival_destination_yes')));
    await waitFor(() => expect(card()).toBeNull());
    expect(answers().map((r) => r.body)).toEqual([
      { p_ride_id: RIDE_ID, p_request_id: Q, p_confirm: false, p_reverses_rejection_id: null },
      { p_ride_id: RIDE_ID, p_request_id: Q, p_confirm: true, p_reverses_rejection_id: R },
    ]);
  });

  it('a failed no is not shown as saved', async () => {
    row = ask('destination');
    backend.onPath('/rest/v1/rpc/rider_respond_driver_arrival', () => json({ message: 'boom' }, { status: 500 }));
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.arrival_destination_title')));
    // The destination no is its own text, never the pickup's "No lo veo".
    expect(screenText()).not.toContain(web('track.gps_check_no'));
    await press(getButton(web('track.arrival_destination_no')));
    await waitFor(() => expect(screenText()).toContain(web('track.arrival_answer_failed')));
    expect(screenText()).not.toContain(web('track.arrival_refusal_saved_destination'));
  });

  it('without 00783 the no says it was not sent and calls nothing', async () => {
    row = ride({ gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null, gps_check_distance_m: 260 });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.gps_check_title')));
    await press(getButton(web('track.gps_check_no')));
    await waitFor(() => expect(screenText()).toContain(web('track.arrival_no_not_sent')));
    expect(answers()).toHaveLength(0);
    expect(calls('/rest/v1/rpc/rider_confirm_driver_arrival')).toHaveLength(0);
  });
});
