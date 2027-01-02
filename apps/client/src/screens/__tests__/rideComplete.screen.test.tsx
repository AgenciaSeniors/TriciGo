// ============================================================
// "Listo" at the end of the ride is never cut (TG-71).
//
// Seen on 6-12: the button showed cut in half with a 34 pt band of background
// under it. The home tab's Screen padded the iPhone's home indicator, so the
// list stopped 34 pt above the bottom edge. Now the ride flows leave that edge
// to their content, which ends with the inset plus a margin.
//
// jsdom does not lay anything out, so this checks the structure that decides
// it: the Screen's safe area has no bottom edge, and the content under "Listo"
// pads the inset. The home screen renders for real against a fake backend; the
// safe area reports an iPhone's insets.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RIDE_PANEL_END_MARGIN } from '@/lib/rideFlowLayout';
import HomeScreen from '../../../app/(tabs)/index';

const HOME_INDICATOR = 34;

vi.mock('react-native-safe-area-context', async () => {
  const { createElement } = await import('react');
  const { View } = await import('react-native');
  const insets = { top: 47, right: 0, bottom: 34, left: 0 };
  const frame = { x: 0, y: 0, width: 393, height: 852 };
  return {
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => frame,
    // Names the edges it pads, so the test can read them.
    SafeAreaView: ({ children, style, edges }: { children?: unknown; style?: unknown; edges?: string[] }) =>
      createElement(View, { style, dataSet: { safeEdges: edges ? edges.join(',') : 'all' } } as never, children as never),
    SafeAreaProvider: ({ children }: { children?: unknown }) => children ?? null,
    initialWindowMetrics: { insets, frame },
  };
});
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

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

const COMPLETED_RIDE = {
  id: '44444444-4444-4444-8444-444444444444',
  customer_id: RIDER.id,
  driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'moto_standard',
  status: 'completed',
  payment_method: 'cash',
  ride_mode: 'passenger',
  pickup_location: { latitude: 23.1357, longitude: -82.3597 },
  pickup_address: 'El Capitolio, Prado',
  dropoff_location: { latitude: 23.1434, longitude: -82.3808 },
  dropoff_address: 'Hotel Nacional, Calle O',
  estimated_fare_cup: 1544,
  estimated_distance_m: 4700,
  estimated_duration_s: 780,
  final_fare_cup: 1544,
  actual_distance_m: 4700,
  actual_duration_s: 780,
  scheduled_at: null,
  is_scheduled: false,
  accepted_at: new Date().toISOString(),
  driver_arrived_at: null,
  pickup_at: null,
  arrived_at_destination_at: null,
  completed_at: new Date().toISOString(),
  canceled_at: null,
  canceled_by: null,
  cancellation_reason: null,
  cancellation_reason_code: null,
  cancellation_fee_cup: 0,
  cancellation_fee_trc: 0,
  share_token: null,
  created_at: new Date().toISOString(),
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(COMPLETED_RIDE as never);
  useRideStore.getState().setFlowStep('completed');
});

it('makes the requester’s own settled share the large amount, including their tip', { timeout: 30_000 }, async () => {
  useRideStore.getState().setActiveRide({
    ...COMPLETED_RIDE, is_split: true, payment_method: 'mixed',
    final_fare_cup: 4569, final_fare_trc: 4569, tip_amount: 100,
    cash_amount_cup: 785, wallet_amount_cup: 3784,
  } as never);
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [
    { id: 'paid', user_id: 'invitee', ride_id: COMPLETED_RIDE.id, share_pct: 50, amount_trc: 1500, accepted_at: COMPLETED_RIDE.accepted_at, payment_status: 'paid' },
    { id: 'pending', user_id: 'pending', ride_id: COMPLETED_RIDE.id, share_pct: 25, amount_trc: null, accepted_at: null, payment_status: 'pending' },
  ]));
  await renderScreen(HomeScreen);
  const amount = tr('a11y.fare_amount', { ns: 'common', amount: '2,384 CUP' });
  await waitFor(() => expect(document.querySelector(`[aria-label="${amount}"]`)?.textContent).toBe('2,384 CUP'));
  expect(screenText()).toContain('Total del viaje 4,669 CUP');
  expect(screenText()).toContain('Cobrado en TriciCoin');
  expect(screenText()).toContain('1,500 CUP');
  expect(screenText()).not.toContain('785 CUP');
});

// TG-111 B1: a split ride whose invitations were all withdrawn is the requester's alone, so the
// line under the amount says what they paid in TriciCoin and in cash.
it('says what the requester paid in cash when no invitee is left', { timeout: 30_000 }, async () => {
  useRideStore.getState().setActiveRide({
    ...COMPLETED_RIDE, is_split: true, payment_method: 'mixed',
    final_fare_cup: 4569, final_fare_trc: 4569, tip_amount: 0,
    cash_amount_cup: 3569, wallet_amount_cup: 1000,
  } as never);
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [
    { id: 'pending', user_id: 'pending', ride_id: COMPLETED_RIDE.id, share_pct: 50, amount_trc: null, accepted_at: null, payment_status: 'pending' },
  ]));
  await renderScreen(HomeScreen);
  // TG-109: the line is the payment line's, with the requester's own figures (TG-111 B1).
  await waitFor(() => expect(screenText()).toContain(
    tr('ride_payment.closed_mixed', { ns: 'rider', wallet: formatTRC(1000), cash: formatCUP(3569) }),
  ));
  expect(screenText()).not.toContain('Pagado:');
  expect(screenText()).toContain('Total del viaje');
});

// TG-109 with TG-111 B1: the payment line waits for the splits. Before they answer it would say
// the ride's whole cash (1,284 CUP here, the invitee's share included) as the requester's.
it('says nothing about how the requester paid until the splits are read', { timeout: 30_000 }, async () => {
  useRideStore.getState().setActiveRide({
    ...COMPLETED_RIDE, is_split: true, payment_method: 'mixed',
    final_fare_cup: 4569, final_fare_trc: 4569, tip_amount: 0,
    cash_amount_cup: 3569, wallet_amount_cup: 1000,
  } as never);
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  backend.onPath('/rest/v1/ride_splits', async (req) => {
    await answered;
    return restRowsResponse(req, [
      { id: 'pending', user_id: 'pending', ride_id: COMPLETED_RIDE.id, share_pct: 50, amount_trc: null, accepted_at: null, payment_status: 'pending' },
    ]);
  });
  await renderScreen(HomeScreen);
  await waitFor(() => expect(screenText()).toContain('Total del viaje'));
  expect(document.querySelector('[data-testid="ride-payment-line"]')).toBeNull();

  answer();
  await waitFor(() => expect(document.querySelector('[data-testid="ride-payment-line"]')).not.toBeNull());
});

// TG-111 R1: the first read of the splits fails; the summary still comes, without remounting.
it('shows the requester’s share once a read after a failed first one answers', { timeout: 30_000 }, async () => {
  useRideStore.getState().setActiveRide({
    ...COMPLETED_RIDE, is_split: true, payment_method: 'mixed',
    final_fare_cup: 4569, final_fare_trc: 4569, tip_amount: 0,
    cash_amount_cup: 1284, wallet_amount_cup: 3285,
  } as never);
  let reads = 0;
  backend.onPath('/rest/v1/ride_splits', (req) => {
    reads += 1;
    if (reads === 1) return json({ message: 'temporary failure' }, { status: 500 });
    return restRowsResponse(req, [
      { id: 'paid', user_id: 'invitee', ride_id: COMPLETED_RIDE.id, share_pct: 50, amount_trc: 2285, accepted_at: COMPLETED_RIDE.accepted_at, payment_status: 'paid' },
    ]);
  });
  await renderScreen(HomeScreen);
  const amount = tr('a11y.fare_amount', { ns: 'common', amount: '2,284 CUP' });
  await waitFor(() => expect(document.querySelector(`[aria-label="${amount}"]`)?.textContent).toBe('2,284 CUP'), 8000);
  expect(reads).toBeGreaterThanOrEqual(2);
  expect(screenText()).toContain('1,284 CUP');
});

// The notice said "Toca otra vez para descartar tu feedback", but a second tap on
// "Omitir" only showed it again: what discards the rating is the notice (TG-92).
describe('skipping the rating after choosing stars', () => {
  it('asks to tap the notice, and only that tap leaves the ride', async () => {
    useRideStore.getState().setRideWithDriver({
      ...COMPLETED_RIDE, driver_user_id: '66666666-6666-4666-8666-666666666666', driver_name: 'QA Moto',
    } as never);
    await renderScreen(HomeScreen);
    const fourStars = '[aria-label="4 estrellas"]';
    await waitFor(() => expect(document.querySelector(fourStars)).not.toBeNull(), 8000);
    await press(document.querySelector(fourStars) as HTMLElement);

    const skip = tr('ride.skip_rating', { ns: 'rider' });
    await press(getButton(skip));
    await press(getButton(skip));
    expect(useRideStore.getState().flowStep).toBe('completed');

    const notice = vi.mocked(Toast.show).mock.calls.at(-1)![0] as { text2?: string; onPress?: () => void };
    expect(notice.text2).toBe('Toca este aviso para descartarla.');
    await act(async () => { notice.onPress!(); });
    expect(useRideStore.getState().activeRide).toBeNull();
  }, 20_000);
});

describe('end of the ride', () => {
  it('runs the list to the bottom edge and ends it under "Listo" with the inset plus a margin', async () => {
    await renderScreen(HomeScreen);
    const done = await waitFor(() => getButton('Listo'));

    // The Screen around the completed ride pads the top and sides, not the bottom.
    const content = document.querySelector('[data-testid="ride-complete-content"]') as HTMLElement;
    expect(content).not.toBeNull();
    const safeArea = content.closest('[data-safe-edges]') as HTMLElement;
    expect(safeArea).not.toBeNull();
    expect(safeArea.getAttribute('data-safe-edges')).toBe('top,left,right');

    // "Listo" is inside that content, and the content pads the home indicator.
    expect(content.contains(done)).toBe(true);
    expect(getComputedStyle(content).paddingBottom).toBe(`${HOME_INDICATOR + RIDE_PANEL_END_MARGIN}px`);
  });
});

/** The closest ancestor that scrolls (react-native-web's ScrollView), or null. */
function scrollingAncestor(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY, overflow } = window.getComputedStyle(node);
    if (['auto', 'scroll'].includes(overflowY) || ['auto', 'scroll'].includes(overflow)) return node;
  }
  return null;
}

// TG-107: the comment box that opens after the stars pushed "Listo" below the bottom edge, and
// "Omitir" sat next to it with the same weight, doing the same thing.
describe('the way out of the end of the ride', () => {
  it('keeps the main button out of the scrolled list, and "Omitir" only once there are stars', async () => {
    useRideStore.getState().setRideWithDriver({
      ...COMPLETED_RIDE, driver_user_id: '66666666-6666-4666-8666-666666666666', driver_name: 'QA Moto',
    } as never);
    await renderScreen(HomeScreen);
    const done = await waitFor(() => getButton('Listo'));
    expect(scrollingAncestor(done)).toBeNull();
    const skip = tr('ride.skip_rating', { ns: 'rider' });
    expect(queryAllButtons(skip)).toHaveLength(0);

    const fourStars = '[aria-label="4 estrellas"]';
    await waitFor(() => expect(document.querySelector(fourStars)).not.toBeNull(), 8000);
    await press(document.querySelector(fourStars) as HTMLElement);

    const submit = getButton(tr('ride.submit_review', { ns: 'rider' }));
    expect(scrollingAncestor(submit)).toBeNull();
    const skipButton = getButton(skip);
    expect(scrollingAncestor(skipButton)).toBeNull();
    // Under the main button, not next to it.
    expect(submit.compareDocumentPosition(skipButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }, 20_000);
});
