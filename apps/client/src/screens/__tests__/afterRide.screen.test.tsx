// TG-112: after-ride paths remain usable with both feature flags off.
// The HTTP backend, services, hooks, translations and screens are real; only Mapbox is replaced.
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Linking } from 'react-native';
import { router } from 'expo-router';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatTime, formatTimestamp } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode } from '@/stores/theme.store';
import DriverProfilePage from '../../../app/driver-profile/[userId]';
import { headerTop, readSharedHeader, sideMargin } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';
import RideDetailScreen from '../../../app/ride/[id]';
import DisputeFormScreen from '../../../app/ride/dispute/[rideId]';
import LostItemReportScreen from '../../../app/ride/lost-item/[rideId]';
import HelpScreen from '../../../app/profile/help';
import RidesScreen from '../../../app/(tabs)/rides';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Rider Test', phone: '+5350000001', role: 'customer', is_active: true };
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER = '55555555-5555-4555-8555-555555555555';
const PROFILE = '44444444-4444-4444-8444-444444444444';
const OTHER_DRIVER = '77777777-7777-4777-8777-777777777777';
const RIDE = {
  id: RIDE_ID, customer_id: RIDER.id, driver_id: PROFILE, status: 'completed',
  ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
  pickup_address: 'Origin Test', dropoff_address: 'Destination Test',
  pickup_lat: 23.13, pickup_lng: -82.35, dropoff_lat: 23.14, dropoff_lng: -82.38,
  estimated_fare_cup: 5278, final_fare_cup: 2240, final_fare_trc: null,
  estimated_distance_m: 3200, estimated_duration_s: 900, actual_duration_s: 900,
  created_at: '2026-01-06T14:30:00Z', completed_at: '2026-01-06T14:55:00Z',
  pickup_at: '2026-01-06T14:40:00Z', share_token: 'test-share-link', vehicle_id: null as string | null,
};
const CANCEL_ID = '88888888-8888-4888-8888-888888888888';
const CANCELED = { ...RIDE, id: CANCEL_ID, status: 'canceled', final_fare_cup: null,
  pickup_address: 'Canceled Origin', dropoff_address: 'Canceled Destination',
  created_at: '2026-01-06T16:15:00Z' };
let backend: FakeSupabase;
let ride: typeof RIDE;

beforeEach(async () => {
  ride = { ...RIDE };
  setThemeMode('light');
  useRideStore.setState({ activeRide: null, rideWithDriver: null });
  useAuthStore.getState().setUser(RIDER as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: false }]));
  backend.onPath('/rest/v1/rides', (req) => {
    const query = new URL(req.path, 'https://test.invalid').searchParams;
    if (query.get('is_scheduled') === 'eq.true') return restRowsResponse(req, []);
    if (query.has('id')) return restRowsResponse(req, query.get('id') === 'eq.' + RIDE_ID ? [ride] : [CANCELED]);
    if (query.get('status')?.includes('searching')) return restRowsResponse(req, []);
    return restRowsResponse(req, [CANCELED, ride]);
  });
  // The ride ended long ago: the safe fallback returns only identity and display name.
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([]));
  backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json([{ driver_user_id: DRIVER, driver_display_name: 'Driver T.' }]));
  backend.onPath('/rest/v1/rpc/get_review_summary', () => json({ average_rating: 4.8, total_reviews: 1, rating_distribution: {}, top_tags: [] }));
  backend.onPath('/rest/v1/reviews', (req) => restRowsResponse(req,
    req.path.includes('reviewer_id=') ? [] : [{
      id: '99999999-9999-4999-8999-999999999999', ride_id: RIDE_ID,
      reviewer_id: RIDER.id, reviewee_id: DRIVER, rating: 5,
      comment: 'Review from the server', created_at: RIDE.created_at,
      reviewer: { full_name: 'Reviewer Test', avatar_url: null }, review_tags: [],
    }],
  ));
  await backend.signIn(RIDER);
});

const riderText = (key: string) => tr(key, { ns: 'rider' });
const supportTarget = (kind: string, rideId = RIDE_ID) => ({ pathname: '/profile/help', params: { newTicket: kind, rideId } });
const ticketPosts = () => backend.requests.filter((req) => req.method === 'POST' && req.path.startsWith('/rest/v1/support_tickets'));

async function openProfile() {
  setSearchParams({ userId: DRIVER, rideId: RIDE_ID });
  await renderScreen(DriverProfilePage);
  await waitFor(() => getByText('Driver T.'));
  await waitFor(() => getByText('Review from the server'));
}

describe('after a ride, with formal reports disabled', { timeout: 30_000 }, () => {
  it.each([
    [DisputeFormScreen, 'ride.report_issue', 'ride_issue'],
    [LostItemReportScreen, 'ride.lost_item', 'lost_item'],
  ] as const)('a direct link to %s has a title and opens support for its ride', async (Screen, titleKey, kind) => {
    setSearchParams({ rideId: RIDE_ID });
    await renderScreen(Screen);
    expect(screenText()).toContain(riderText(titleKey));
    await press(getButton(riderText('ride.after_ride_support')));
    expect(router.push).toHaveBeenCalledWith(supportTarget(kind));
  });

  it('the completed detail keeps rating, date and both support paths, and blocking is last', async () => {
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText(riderText('ride.ride_detail')));
    await waitFor(() => getByText(riderText('ride.rate_driver_cta')));
    const date = getByText(formatTimestamp(RIDE.created_at, 'absolute'));
    const title = getByText(riderText('ride.ride_detail'));
    const origin = getByText('Origin Test');
    expect(title.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(date.compareDocumentPosition(origin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await press(getButton(riderText('ride.report_issue')));
    expect(router.push).toHaveBeenLastCalledWith(supportTarget('ride_issue'));
    await press(getButton(riderText('ride.lost_item')));
    expect(router.push).toHaveBeenLastCalledWith(supportTarget('lost_item'));
    const buttons = queryAllButtons(/./);
    expect(buttons.at(-1)?.textContent).toContain(tr('block.block_driver'));
    await press(getButton(riderText('ride.view_driver_profile')));
    expect(router.push).toHaveBeenLastCalledWith('/driver-profile/' + DRIVER + '?rideId=' + RIDE_ID);
  });

  it('an old profile has the safe name and reviews, with no invented stats, vehicle, badge or contact buttons', async () => {
    await openProfile();
    expect(screenText()).toContain('4.8');
    expect(screenText()).not.toMatch(/0\s*viajes/);
    expect(screenText()).not.toContain(riderText('ride.driver_profile_vehicle'));
    expect(screenText()).not.toContain(riderText('ride.driver_profile_verified'));
    expect(queryAllButtons(riderText('ride.call_driver'))).toHaveLength(0);
    expect(queryAllButtons(riderText('ride.driver_profile_chat'))).toHaveLength(0);
    expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/vehicles'))).toBe(false);
    await press(getButton(riderText('ride.report_driver_a11y')));
    expect(router.push).toHaveBeenLastCalledWith(supportTarget('ride_issue'));
  });

  it.each(['completed', 'disputed', 'canceled', 'accepted', 'in_progress'])(
    'an old assigned %s ride opens its driver profile from detail without the store', async (status) => {
      ride = { ...RIDE, status };
      backend.onPath('/rest/v1/rpc/get_past_driver_profile', () => json([{
        driver_display_name: 'Driver T.', total_rides_completed: 247,
        vehicle_make: 'Current Make', vehicle_model: 'Current Model', vehicle_color: 'Current Color',
      }]));
      setSearchParams({ id: RIDE_ID });
      await renderScreen(RideDetailScreen);
      await press(await waitFor(() => getButton(riderText('ride.view_driver_profile'))));
      expect(router.push).toHaveBeenLastCalledWith('/driver-profile/' + DRIVER + '?rideId=' + RIDE_ID);
      await openProfile();
      await waitFor(() => getByText('247'));
      expect(screenText()).toContain('Current Make Current Model');
      expect(screenText()).toContain('Current Color');
      expect(queryAllButtons(riderText('ride.call_driver'))).toHaveLength(0);
      expect(queryAllButtons(riderText('ride.driver_profile_chat'))).toHaveLength(0);
      expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/vehicles'))).toBe(false);
      expect(backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/get_past_driver_profile'))?.body)
        .toEqual({ p_driver_id: PROFILE });
    },
  );

  it('an old canceled profile tolerates a missing 00759 and keeps reviews', async () => {
    ride = { ...RIDE, status: 'canceled' };
    backend.onPath('/rest/v1/rpc/get_past_driver_profile', () => json({
      code: 'PGRST202', message: 'Could not find the function public.get_past_driver_profile',
    }, { status: 404 }));
    await openProfile();
    await waitFor(() => expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/rpc/get_past_driver_profile'))).toBe(true));
    expect(screenText()).toContain('Review from the server');
    expect(screenText()).not.toContain(tr('load_error'));
    expect(screenText()).not.toContain(riderText('ride.driver_profile_vehicle'));
    expect(queryAllButtons(riderText('ride.call_driver'))).toHaveLength(0);
    expect(queryAllButtons(riderText('ride.driver_profile_chat'))).toHaveLength(0);
  });

  it.each([200, 0, null])('canceled history preserves a cancellation fee of %s CUP', async (fee) => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req,
      req.path.includes('is_scheduled=') ? [] : [{ ...CANCELED, cancellation_fee_cup: fee }]));
    await renderScreen(RidesScreen);
    const row = await waitFor(() => getButton(/Canceled Origin/));
    if (fee === 200) {
      expect(row.textContent).toContain('200 CUP');
      expect(row.textContent).not.toContain(riderText('rides_history.canceled_without_charge'));
    } else {
      expect(row.textContent).toContain(riderText('rides_history.canceled_without_charge'));
      expect(row.textContent).not.toContain('CUP');
    }
  });

  it('00759 enriches an old profile with maintained trips and the current vehicle, without plate or verification', async () => {
    backend.onPath('/rest/v1/rpc/get_past_driver_profile', () => json([{
      driver_display_name: 'Driver T.', total_rides_completed: 247,
      vehicle_make: 'Current Make', vehicle_model: 'Current Model', vehicle_color: 'Current Color',
      plate_number: 'TEST-PRIVATE-PLATE', is_verified: true,
    }]));
    await openProfile();
    await waitFor(() => getByText('247'));
    expect(screenText()).toContain('Current Make Current Model');
    expect(screenText()).toContain('Current Color');
    expect(screenText()).not.toContain('TEST-PRIVATE-PLATE');
    expect(screenText()).not.toContain(riderText('ride.driver_profile_verified'));
    expect(screenText()).toContain('Review from the server');
    expect(queryAllButtons(riderText('ride.call_driver'))).toHaveLength(0);
    expect(queryAllButtons(riderText('ride.driver_profile_chat'))).toHaveLength(0);
    const request = backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/get_past_driver_profile'));
    expect(request?.body).toEqual({ p_driver_id: PROFILE });
  });

  it.each([
    [404, { code: 'PGRST202', message: 'Could not find the function public.get_past_driver_profile' }],
    [503, { message: 'Unavailable' }],
  ])('without 00759 or on error (%s), the safe name and reviews remain without invented stats or a visible error', async (status, body) => {
    backend.onPath('/rest/v1/rpc/get_past_driver_profile', () => json(body, { status }));
    await openProfile();
    await waitFor(() => expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/rpc/get_past_driver_profile'))).toBe(true));
    expect(screenText()).not.toMatch(/0\s*viajes/);
    expect(screenText()).not.toContain(riderText('ride.driver_profile_vehicle'));
    expect(screenText()).not.toContain(riderText('ride.driver_profile_verified'));
    expect(screenText()).not.toContain(tr('load_error'));
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
    expect(screenText()).toContain('Driver T.');
    expect(screenText()).toContain('Review from the server');
  });

  it('00759 with no active vehicle shows its trip count without an empty vehicle section', async () => {
    backend.onPath('/rest/v1/rpc/get_past_driver_profile', () => json([{
      driver_display_name: 'Driver T.', total_rides_completed: 247,
      vehicle_make: null, vehicle_model: null, vehicle_color: null,
    }]));
    await openProfile();
    await waitFor(() => getByText('247'));
    expect(screenText()).not.toContain(riderText('ride.driver_profile_vehicle'));
  });

  it('a legacy profile link without rideId finds its own finished ride without the store', async () => {
    setSearchParams({ userId: DRIVER });
    await renderScreen(DriverProfilePage);
    await waitFor(() => getByText('Driver T.'));
    expect(screenText()).not.toMatch(/0\s*viajes/);
  });

  it.each([OTHER_DRIVER, DRIVER])('never borrows identity or contact actions from a different trip in memory (driver %s)', async (storedDriver) => {
    useRideStore.setState({ activeRide: { ...RIDE, id: CANCEL_ID, status: 'in_progress' } as never,
      rideWithDriver: { ...RIDE, id: CANCEL_ID, status: 'in_progress', driver_user_id: storedDriver,
        driver_name: 'Wrong Driver', driver_total_rides: 999, driver_phone: '+5350000009', vehicle_make: 'Wrong Vehicle' } as never });
    await openProfile();
    expect(screenText()).not.toContain('Wrong Driver');
    expect(screenText()).not.toContain('Wrong Vehicle');
    expect(screenText()).not.toContain('999');
    expect(queryAllButtons(riderText('ride.call_driver'))).toHaveLength(0);
    expect(queryAllButtons(riderText('ride.driver_profile_chat'))).toHaveLength(0);
  });

  it('a completed ride within the read window shows the available stats and vehicle but no contact actions', async () => {
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: DRIVER, rating_avg: 4.8, total_rides_completed: 120 }]));
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ full_name: 'Driver T.', avatar_url: null, phone: '+5350000002' }]));
    ride = { ...RIDE, created_at: new Date(Date.now() - 3_600_000).toISOString(), vehicle_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [{ make: 'Vehicle Test', model: 'Model Test', year: 2020, color: 'Blue', plate_number: 'TEST001' }]));
    await openProfile();
    expect(screenText()).toContain('120');
    expect(screenText()).toContain('Vehicle Test');
    expect(screenText()).not.toContain('TEST001');
    expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/rpc/get_past_driver_profile'))).toBe(false);
    expect(queryAllButtons(riderText('ride.call_driver'))).toHaveLength(0);
    expect(queryAllButtons(riderText('ride.driver_profile_chat'))).toHaveLength(0);
    expect(screenText()).not.toContain(riderText('ride.driver_profile_verified'));
  });

  it.each([['es', 'Llamar', 'Chat'], ['en', 'Call', 'Chat'], ['pt', 'Ligar', 'Conversar']])('an active profile in %s reads real data and its contact buttons work', async (lng, callLabel, chatLabel) => {
    await i18n.changeLanguage(lng);
    ride = { ...RIDE, created_at: new Date(Date.now() - 3_600_000).toISOString(), status: 'in_progress', vehicle_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: DRIVER, rating_avg: 4.8, total_rides_completed: 120 }]));
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ full_name: 'Driver T.', avatar_url: null, phone: '+5350000002' }]));
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [{ make: 'Vehicle Test', model: 'Model Test', year: 2020, color: 'Blue', plate_number: 'TEST001' }]));
    useRideStore.setState({ activeRide: ride as never });
    await openProfile();
    expect(screenText()).toContain('120');
    expect(screenText()).toContain('Vehicle Test');
    expect(screenText()).not.toContain(riderText('ride.driver_profile_verified'));
    const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await press(getButton(callLabel));
    expect(openURL).toHaveBeenCalledWith('tel:+5350000002');
    openURL.mockRestore();
    await press(getButton(chatLabel));
    expect(router.push).toHaveBeenLastCalledWith('/chat/' + RIDE_ID);
    // A terminal status in the store closes contact immediately, without a reload.
    await act(async () => { useRideStore.setState({ activeRide: { ...ride, status: 'completed' } as never }); });
    expect(queryAllButtons(callLabel)).toHaveLength(0);
    expect(queryAllButtons(chatLabel)).toHaveLength(0);
  });

  it('canceled history rows show no charge or payment pill, and each row owns its time and fare', async () => {
    await renderScreen(RidesScreen);
    const canceled = await waitFor(() => getButton(/Canceled Origin/));
    const completed = getButton(/Origin Test/);
    expect(canceled.textContent).toContain(riderText('rides_history.canceled_without_charge'));
    expect(canceled.textContent).not.toContain(riderText('payment.cash'));
    expect(canceled.textContent).not.toContain('CUP');
    expect(canceled.textContent).toContain(formatTime(CANCELED.created_at));
    expect(completed.textContent).toContain(formatTime(RIDE.created_at));
    expect(completed.textContent).toMatch(/2[,.]240/);
    expect(completed.textContent).toContain(riderText('payment.cash'));
    await press(canceled);
    expect(router.push).toHaveBeenLastCalledWith('/ride/' + CANCEL_ID);
    await press(completed);
    expect(router.push).toHaveBeenLastCalledWith('/ride/' + RIDE_ID);
  });

  it('Help describes a support path that exists even when lost and found is off', async () => {
    await renderScreen(HelpScreen);
    await press(getByText(tr('profile.faq_q6')));
    expect(screenText()).toContain(tr('profile.faq_a6'));
    expect(tr('profile.faq_a6')).not.toContain("'Objeto perdido'");
    await press(getButton(tr('profile.help_create_ticket')));
    expect(screenText()).toContain(tr('profile.help_reply_delivery'));
  });

  it.each(['ride_issue', 'lost_item'])('support keeps the %s trip preselected, including an old ride outside the recent choices', async (kind) => {
    const oldId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    setSearchParams({ newTicket: kind, rideId: oldId });
    backend.onPath('/rest/v1/support_tickets', (req) => req.method === 'POST'
      ? json({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...(req.body as object) }, { status: 201 })
      : restRowsResponse(req, []));
    await renderScreen(HelpScreen);
    await waitFor(() => getButton(tr('profile.help_submit_ticket')));
    expect(screenText()).toContain(tr('profile.help_reply_delivery'));
    expect(screenText()).toContain(tr('profile.help_linked_ride', { id: oldId.substring(0, 8) }));
    await press(getButton(tr('profile.help_submit_ticket')));
    await waitFor(() => expect(ticketPosts()).toHaveLength(1));
    expect(ticketPosts()[0]!.body).toMatchObject({ ride_id: oldId, category: 'ride_issue',
      subject: tr(kind === 'lost_item' ? 'profile.help_lost_item_subject' : 'profile.help_ride_issue_subject') });
  });

  it('support offers recent trips optionally, and says where replies arrive in all three languages', async () => {
    backend.onPath('/rest/v1/support_tickets', (req) => req.method === 'POST'
      ? json({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...(req.body as object) }, { status: 201 })
      : restRowsResponse(req, []));
    await renderScreen(HelpScreen);
    await press(getButton(tr('profile.help_create_ticket')));
    await waitFor(() => getButton(/Destination Test/));
    await press(getButton(/Destination Test/));
    await typeInto(getField(tr('profile.help_subject_placeholder')), 'Ride problem');
    await press(getButton(tr('profile.help_submit_ticket')));
    await waitFor(() => expect(ticketPosts()).toHaveLength(1));
    expect(ticketPosts()[0]!.body).toMatchObject({ ride_id: RIDE_ID });
    await press(getButton(tr('profile.help_create_ticket')));
    await typeInto(getField(tr('profile.help_subject_placeholder')), 'General problem');
    await press(getButton(tr('profile.help_submit_ticket')));
    await waitFor(() => expect(ticketPosts()).toHaveLength(2));
    expect(ticketPosts()[1]!.body).toMatchObject({ ride_id: null });
    // Render each translation in the still-open form; tr() deliberately always returns Spanish.
    await press(getButton(tr('profile.help_create_ticket')));
    for (const [lng, expected] of [
      ['es', 'Te avisaremos por una notificación cuando soporte responda.'],
      ['en', 'We will notify you when support replies.'],
      ['pt', 'Enviaremos uma notificação quando o suporte responder.'],
    ]) {
      await act(async () => { await i18n.changeLanguage(lng); });
      expect(screenText()).toContain(expected);
    }
  });
});

describe('driver profile: the shared header (TG-104)', { timeout: 30_000 }, () => {
  it('has the 44 pt back circle with the title on the same line', async () => {
    await openProfile();
    const h = readSharedHeader(riderText('common.back'));
    expect(h.circle).toEqual([44, 44]);
    expect(h.lineMinHeight).toBe(44);
    expect(h.title).toBe(riderText('ride.driver_profile_title'));
    expect(h.titleFont).toContain('BricolageGrotesque_700Bold');
  });
});

describe.each([0, 47, 59])('driver profile header with a %i pt top inset (TG-104 R1-03)', (top) => {
  it('puts the header line SCREEN_HEADER_TOP below the safe area, on the 20 pt gutter', { timeout: 30_000 }, async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    await openProfile();
    expect(headerTop(riderText('common.back'))).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getButton(riderText('common.back')))).toBe(20);
  });
});
