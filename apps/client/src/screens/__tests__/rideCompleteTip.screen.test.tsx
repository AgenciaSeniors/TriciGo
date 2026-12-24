// A tip whose answer was lost (TG-18). The tip may already be charged, so sending it again has to be the
// same attempt: add_tip_once (00818) charges an attempt once. The screen and the service are the real
// ones, against a fake backend that loses the first answer.
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import { cleanupScreens, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideCompleteView } from '@/components/RideCompleteView';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;
const now = new Date().toISOString();
const RIDE = {
  customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555', service_type: 'moto_standard',
  status: 'completed', payment_method: 'tricicoin', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1357, longitude: -82.3597 }, pickup_address: 'El Capitolio, Prado',
  dropoff_location: { latitude: 23.1434, longitude: -82.3808 }, dropoff_address: 'Hotel Nacional, Calle O',
  estimated_fare_cup: 1000, estimated_fare_trc: 1000, final_fare_cup: 1000, final_fare_trc: 1000, tip_amount: 0,
  estimated_distance_m: 4700, estimated_duration_s: 780, actual_distance_m: 4700, actual_duration_s: 780,
  scheduled_at: null, is_scheduled: false, share_token: null, completed_at: now, created_at: now,
};
const DRIVER = {
  driver_user_id: '66666666-6666-4666-8666-666666666666', driver_name: 'Ana Pérez', driver_avatar_url: null, driver_rating: 4.9,
  driver_phone: null, driver_masked_phone: null, driver_total_rides: 120, vehicle_make: 'Suzuki', vehicle_model: 'GN125',
  vehicle_color: 'Negro', vehicle_plate: 'QA-0141', vehicle_photo_url: null, vehicle_year: 2022, vehicle_type: 'moto',
};

const t = (key: string) => tr(key, { ns: 'rider' });
const tip = (amount: string) => getButton(new RegExp(`^${t('ride.tip_confirm')} · ${amount}`));
let backend: FakeSupabase;
const sent = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/add_tip')).map((r) => r.body as Record<string, unknown>);
const lost = (): never => { throw new TypeError('Network request failed'); };

/** The finished ride with the first tip, of 10%, already sent and its answer lost. */
async function loseTheFirst(rideId: string, second: () => Response) {
  let answers = 0;
  backend.onPath('/rest/v1/rpc/add_tip', () => (++answers === 1 ? lost() : second()));
  const ride = { ...RIDE, id: rideId };
  useRideStore.getState().setActiveRide(ride as never);
  useRideStore.getState().setRideWithDriver({ ...ride, ...DRIVER } as never);
  useRideStore.getState().setFlowStep('completed');
  await renderScreen(RideCompleteView);
  await press(await waitFor(() => getButton(/^10% ·/)));
  await press(tip('100'));
  await waitFor(() => expect(vi.mocked(Toast.show).mock.calls.at(-1)?.[0]).toMatchObject({ type: 'error' }));
  expect(sent()).toHaveLength(1);
  expect(screenText()).not.toContain(t('ride.thanks_tip'));
}

beforeEach(async () => {
  vi.mocked(Toast.show).mockClear();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('a tip whose answer was lost', () => {
  it('is sent again as the same attempt, and counts once', async () => {
    await loseTheFirst('44444444-4444-4444-8444-000000000001', () => json('tip-1'));
    await press(tip('100'));
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
    expect(sent()).toHaveLength(2);
    expect(sent()[0]!.p_attempt_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(useRideStore.getState().activeRide?.tip_amount).toBe(100);
  });

  it('and had gone through: another amount is not charged, and the app says which one was', async () => {
    await loseTheFirst('44444444-4444-4444-8444-000000000002', () => json({
      code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: '100',
    }, { status: 400 }));
    await press(getButton(/^20% ·/));
    await press(tip('200'));
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
    expect(useRideStore.getState().activeRide?.tip_amount).toBe(100);
    expect(vi.mocked(Toast.show).mock.calls.at(-1)?.[0]).toMatchObject({
      type: 'info', text1: t('ride.tip_already_sent'), text2: expect.stringContaining('100 TriciCoin'),
    });
  });

  // Review of #2090: a read of the ride brought the tip while the second try was on its way.
  it('counts once, on the ride and in its pending rating, when a read brings it first', async () => {
    const id = '44444444-4444-4444-8444-000000000004';
    await loseTheFirst(id, () => {
      const read = { ...RIDE, id, version: 2, tip_amount: 100 } as never;
      useRideStore.getState().queueRideReview(read);
      return json({ code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: '100' }, { status: 400 });
    });
    await press(getButton(/^20% ·/));
    await press(tip('200'));
    await waitFor(() => expect(vi.mocked(Toast.show).mock.calls.at(-1)?.[0]).toMatchObject({ type: 'info' }));
    expect(useRideStore.getState().activeRide?.tip_amount).toBe(100);
    expect(useRideStore.getState().pendingReviewsById[id]?.tip_amount).toBe(100);
  });

  // Review of #2090, tip-once-v3 R1: two taps on "Confirmar" in the same frame shared one call, and the
  // second confirmation added the tip again: one charge of 100, tip_amount 200 on the screen.
  it('two taps in the same frame are one tip, on the ride and in its pending rating', async () => {
    const id = '44444444-4444-4444-8444-000000000005';
    backend.onPath('/rest/v1/rpc/add_tip', () => {
      useRideStore.getState().queueRideReview({ ...RIDE, id } as never);
      return json('tip-1');
    });
    const ride = { ...RIDE, id };
    useRideStore.getState().setActiveRide(ride as never);
    useRideStore.getState().setRideWithDriver({ ...ride, ...DRIVER } as never);
    useRideStore.getState().setFlowStep('completed');
    await renderScreen(RideCompleteView);
    await press(await waitFor(() => getButton(/^10% ·/)));
    const confirm = tip('100');
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => expect(screenText()).toContain(t('ride.thanks_tip')));
    expect(sent()).toHaveLength(1);
    expect(useRideStore.getState().activeRide?.tip_amount).toBe(100);
    expect(useRideStore.getState().pendingReviewsById[id]?.tip_amount).toBe(100);
  });

  // The attempt id lives in memory. After closing the app, the finished ride comes back as the server has
  // it, with the tip that was charged.
  it('is not offered again once the ride comes back with it', async () => {
    const id = '44444444-4444-4444-8444-000000000003';
    await loseTheFirst(id, () => json('tip-2'));
    await cleanupScreens();
    useRideStore.getState().resetAll();
    const ride = { ...RIDE, id, tip_amount: 100 };
    useRideStore.getState().setActiveRide(ride as never);
    useRideStore.getState().setRideWithDriver({ ...ride, ...DRIVER } as never);
    useRideStore.getState().setFlowStep('completed');
    await renderScreen(RideCompleteView);
    await waitFor(() => expect(screenText()).toContain('100 TriciCoin'));
    expect(queryAllButtons(/^\d+% ·/)).toHaveLength(0);
    expect(screenText()).not.toContain(t('ride.tip_title'));
  });
});
