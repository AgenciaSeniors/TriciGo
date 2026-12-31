// ============================================================
// Cancelling from the rider's active ride, with a driver on the way (TG-114).
//
// RideActiveView renders for real against a fake backend: "Cancelar viaje"
// asks the server for the rating impact, the sheet names the driver and shows
// that impact before the reasons, and a cancel that goes through ends with a
// notice instead of a silent jump home. The sheet's safety action opens the
// ride's safety options. Only the Mapbox map is left out: it needs a device.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Notifications from 'expo-notifications';
import Toast from 'react-native-toast-message';
import { getButton, getByText, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';
import { startRideWatcher } from '@/hooks/rideWatcher';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE = {
  id: '44444444-4444-4444-8444-444444444444',
  customer_id: RIDER.id,
  driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'moto_standard',
  status: 'driver_en_route',
  payment_method: 'cash',
  ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio, Prado',
  dropoff_location: { latitude: 23.1436, longitude: -82.3829 },
  dropoff_address: 'Hotel Nacional, Calle O',
  estimated_fare_cup: 1544,
  estimated_distance_m: 3200,
  estimated_duration_s: 720,
  final_fare_cup: null,
  scheduled_at: null,
  is_scheduled: false,
  accepted_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  share_token: null,
  cancellation_fee_cup: 0,
  cancellation_fee_trc: 0,
  created_at: new Date(Date.now() - 6 * 60_000).toISOString(),
};

const RIDE_WITH_DRIVER = {
  ...RIDE,
  driver_user_id: '66666666-6666-4666-8666-666666666666',
  driver_name: 'Ana Pérez',
  driver_avatar_url: null,
  driver_rating: 4.9,
  driver_phone: '+5350000002',
  driver_masked_phone: null,
  driver_total_rides: 120,
  vehicle_make: 'Suzuki',
  vehicle_model: 'GN125',
  vehicle_color: 'Negro',
  vehicle_plate: 'QA-0141',
  vehicle_photo_url: null,
  vehicle_year: 2022,
  vehicle_type: 'moto',
};

const t = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...options });

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // A late cancel: five minutes after the driver accepted, and not the first of the day.
  backend.onPath('/rest/v1/rpc/preview_cancellation_rating_impact', () => json({
    rating_penalized: true, is_grace: false, cancel_count_24h: 1, rating_value: 3, stars_before: 4.8, stars_after: 4.6,
  }));
  backend.onPath('/rest/v1/rpc/cancel_ride', () => json({
    success: true, rating_penalized: false, is_grace: true, cancel_count_24h: 0, stars_before: 4.8, stars_after: 4.8,
  }));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(RIDE as never);
  useRideStore.getState().setRideWithDriver(RIDE_WITH_DRIVER as never);
  useRideStore.getState().setFlowStep('active');
});

async function openCancelSheet() {
  await renderScreen(RideActiveView);
  await press(getButton(t('ride.cancel_ride')));
  await waitFor(() => getByText(t('ride.cancel_reason_label')));
}

describe('rider cancels with a driver on the way', { timeout: 30_000 }, () => {
  it('reads who is coming and the rating drop before choosing a reason', async () => {
    await openCancelSheet();

    const text = screenText();
    const sheet = text.slice(text.indexOf(t('ride.cancel_title')));
    expect(sheet).toContain(t('ride.cancel_driver_coming_named', { name: 'Ana Pérez' }));
    expect(sheet.indexOf(t('ride.cancel_rating_drop'))).toBeGreaterThan(-1);
    expect(sheet.indexOf(t('ride.cancel_rating_drop'))).toBeLessThan(sheet.indexOf(t('ride.cancel_reason_label')));
  }, 30000);

  it('gets a notice once the cancel went through', async () => {
    await openCancelSheet();

    await press(getByText(t('ride.cancel_reason_changed_plans')).closest('[role="radio"]') as HTMLElement);
    await press(getButton(t('ride.cancel_confirm')));

    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      text1: t('ride.rider_canceled_title'),
    })));
    const cancel = backend.requests.find((r) => r.path.startsWith('/rest/v1/rpc/cancel_ride'));
    expect(cancel?.body).toMatchObject({ p_ride_id: RIDE.id, p_reason: 'changed_plans' });
    expect(useRideStore.getState().activeRide).toBeNull();
  }, 30000);

  it('goes from the sheet to the safety options without cancelling', async () => {
    await openCancelSheet();
    const safetyTitle = tr('safety.title', { ns: 'common' });
    expect(screenText()).not.toContain(safetyTitle);

    // The safety sheet waits for the cancel sheet to slide out (a second modal
    // does not show on iOS while the first one is still leaving).
    vi.useFakeTimers();
    try {
      await press(getButton(t('ride.cancel_safety_options')));
      expect(screenText()).not.toContain(safetyTitle);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
    } finally {
      vi.useRealTimers();
    }

    expect(screenText()).toContain(safetyTitle);
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/cancel_ride'))).toBe(false);
  }, 30000);
});

describe('TG-507 confirmation at the end of the grace period', () => {
  const preview = '/rest/v1/rpc/preview_cancellation_rating_impact';
  const checked = '/rest/v1/rpc/cancel_ride_with_impact';
  const penalty = { rating_penalized: true, is_grace: false, cancel_count_24h: 1,
    rating_value: 3, stars_before: 4.8, stars_after: 4.6 };
  const choose = async () => press(getByText(t('ride.cancel_reason_changed_plans')).closest('[role="radio"]') as HTMLElement);

  it('keeps the ride and requires a distinct confirmation of the new rating', async () => {
    backend.onPath(preview, () => json({ rating_penalized: false, is_grace: true }));
    let calls = 0;
    backend.onPath(checked, () => json(++calls === 1
      ? { error: 'ride_cancel_impact_changed', ...penalty }
      : { success: true, ...penalty }));
    await openCancelSheet();
    await choose();
    expect(screenText()).toContain(t('ride.cancel_no_penalty'));
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => getByText(t('ride.cancel_rating_drop')));
    expect(calls).toBe(1);
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
    expect(screenText()).not.toContain(t('ride.cancel_no_penalty'));
    expect(Toast.show).not.toHaveBeenCalled();
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    expect(backend.requests.filter(r => r.path === checked).map(r => r.body)).toMatchObject([
      { p_expected_penalized: false, p_reason: 'changed_plans' },
      { p_expected_penalized: true, p_expected_stars_before: 4.8, p_expected_stars_after: 4.6, p_reason: 'changed_plans' },
    ]);
  });

  it('keeps a safe exit after a conflict without resubmitting', async () => {
    backend.onPath(preview, () => json({ rating_penalized: false }));
    backend.onPath(checked, () => json({ error: 'ride_cancel_impact_changed', ...penalty }));
    await openCancelSheet();
    await choose();
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => getByText(t('ride.cancel_rating_drop')));
    await press(getButton(t('ride.cancel_go_back')));
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
    expect(backend.requests.filter(r => r.path === checked)).toHaveLength(1);
  });

  it('retries only the preview when the server gives no verdict', async () => {
    let reads = 0;
    backend.onPath(preview, () => json(++reads === 1 ? {} : penalty));
    await openCancelSheet();
    await choose();
    await waitFor(() => getByText(t('ride.cancel_impact_unknown')));
    await press(getButton(tr('retry', { ns: 'common' })));
    await waitFor(() => getByText(t('ride.cancel_rating_drop')));
    expect(reads).toBe(2);
    expect(backend.requests.some(r => r.path.startsWith('/rest/v1/rpc/cancel_ride'))).toBe(false);
  });

  it('lets the rider cancel when the impact cannot be read, and says that it is unknown', async () => {
    backend.onPath(preview, () => json({ message: 'down' }, { status: 500 }));
    await openCancelSheet();
    await waitFor(() => getByText(t('ride.cancel_impact_unknown')));
    await choose();
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    expect(backend.requests.find(r => r.path === '/rest/v1/rpc/cancel_ride')?.body)
      .toMatchObject({ p_reason: 'changed_plans', p_expected_status: 'driver_en_route' });
    expect(backend.requests.some(r => r.path === checked)).toBe(false);
  });

  it('does not wait more than five seconds for the impact', async () => {
    backend.onPath(preview, () => new Promise<Response>(() => {}));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await openCancelSheet();
      await choose();
      expect(isDisabled(getButton(t('ride.cancel_confirm')))).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
      expect(screenText()).toContain(t('ride.cancel_impact_unknown'));
      expect(isDisabled(getButton(t('ride.cancel_confirm')))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // The app may arrive before the migration: the rider still has to be able to cancel.
  const missing = () => json({ code: 'PGRST202',
    message: 'Could not find the function public.cancel_ride_with_impact(p_ride_id) in the schema cache' }, { status: 404 });

  it('cancels as before on a server without 00871, after reading the same impact again', async () => {
    backend.onPath(preview, () => json(penalty));
    backend.onPath(checked, missing);
    await openCancelSheet();
    await choose();
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    expect(backend.requests.filter(r => r.path === preview)).toHaveLength(2);
    expect(backend.requests.filter(r => r.path === '/rest/v1/rpc/cancel_ride')).toHaveLength(1);
  });

  it('shows the new impact on a server without 00871, and cancels nothing', async () => {
    let reads = 0;
    backend.onPath(preview, () => json(++reads === 1 ? { rating_penalized: false } : penalty));
    backend.onPath(checked, missing);
    await openCancelSheet();
    await choose();
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => getByText(t('ride.cancel_impact_changed_drop')));
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
    expect(backend.requests.some(r => r.path === '/rest/v1/rpc/cancel_ride')).toBe(false);
  });

  const canceledByRider = () => ({ ...RIDE, status: 'canceled', canceled_by: RIDER.id, canceled_at: new Date().toISOString() });
  const lost = () => { throw new TypeError('Network request failed'); };
  /** As the server answers: a canceled ride is not among the active ones. */
  const rideRows = (canceled: boolean) => (req: FakeRequest) =>
    restRowsResponse(req, !canceled ? [RIDE] : /[?&]status=in\./.test(req.path) ? [] : [canceledByRider()]);
  const said = () => vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text2);

  // The answer said what it did to the rating: without it the app says that the ride is canceled, and no more.
  it.each([
    ['the impact that was read', 'changed_plans', checked],
    ['an unknown impact', 'changed_plans', '/rest/v1/rpc/cancel_ride'],
    ['safety', 'safety', '/rest/v1/rpc/cancel_ride'],
  ])('knows that it canceled when the answer was lost, with %s', async (label, reason, path) => {
    const stop = startRideWatcher(RIDER.id);
    try {
      let canceled = false;
      backend.onPath('/rest/v1/rides', (req) => rideRows(canceled)(req));
      backend.onPath(path, () => { canceled = true; return lost(); });
      if (label === 'an unknown impact') backend.onPath(preview, () => json({}));
      await openCancelSheet();
      if (reason === 'safety') await press(getByText(t('ride.cancel_safety_reason')).closest('[role="radio"]') as HTMLElement);
      else await choose();
      await press(getButton(t('ride.cancel_confirm')));
      await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
      await waitFor(() => expect(Toast.show).toHaveBeenCalled());
      expect(said()).toEqual([t('ride.rider_canceled_msg')]);
      expect(backend.requests.filter(r => r.path.startsWith('/rest/v1/rpc/cancel_ride')).map(r => r.path)).toEqual([path]);
    } finally {
      stop();
    }
  });

  it('says that it does not know, and back online it never blames the driver', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const stop = startRideWatcher(RIDER.id);
    try {
      let online = true;
      let canceled = false;
      backend.onPath('/rest/v1/rides', (req) => (online ? rideRows(canceled)(req) : lost()));
      backend.onPath(checked, () => { canceled = true; online = false; return lost(); });
      await openCancelSheet();
      await choose();
      await press(getButton(t('ride.cancel_confirm')));
      await waitFor(() => getByText(t('ride.cancel_unconfirmed')));
      expect(screenText()).not.toContain(t('home.web_cancel_failed'));
      expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
      expect(Toast.show).not.toHaveBeenCalled();
      vi.mocked(Notifications.scheduleNotificationAsync).mockClear();
      online = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
      await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
      expect(said()).toEqual([t('ride.rider_canceled_msg')]);
      expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
      expect(backend.requests.filter(r => r.path === checked)).toHaveLength(1);
    } finally {
      stop();
      vi.useRealTimers();
    }
  });

  it('allows safety while the preview is pending and ignores the late reply', async () => {
    let finish!: (response: Response) => void;
    backend.onPath(preview, () => new Promise<Response>(resolve => { finish = resolve; }));
    await openCancelSheet();
    await press(getByText(t('ride.cancel_safety_reason')).closest('[role="radio"]') as HTMLElement);
    await press(getButton(t('ride.cancel_confirm')));
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    await act(async () => finish(json(penalty)));
    expect(backend.requests.find(r => r.path === '/rest/v1/rpc/cancel_ride')?.body)
      .toMatchObject({ p_reason: 'safety' });
    expect(backend.requests.some(r => r.path === checked)).toBe(false);
  });

  it('does not resubmit on repeated taps, and says that a refused call did not cancel', async () => {
    let finish!: (response: Response) => void;
    backend.onPath(checked, () => new Promise<Response>(resolve => { finish = resolve; }));
    await openCancelSheet();
    await choose();
    const button = getButton(t('ride.cancel_confirm'));
    await act(async () => { button.click(); button.click(); });
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    await act(async () => finish(json({ code: '42501', message: 'permission denied' }, { status: 403 })));
    await waitFor(() => getByText(t('home.web_cancel_failed')));
    expect(backend.requests.filter(r => r.path.startsWith('/rest/v1/rpc/cancel_ride'))).toHaveLength(1);
    expect(useRideStore.getState().activeRide?.id).toBe(RIDE.id);
  });
});
