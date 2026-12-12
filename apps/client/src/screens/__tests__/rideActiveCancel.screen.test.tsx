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
import Toast from 'react-native-toast-message';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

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
