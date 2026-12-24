// ============================================================
// Rating the driver at the end of the ride (TG-114).
//
// The store's rating sheet used to come 1.5 s after "Enviar calificación": two
// requests in a row. A good rating now only keeps the moment; the app asks the
// store later, at a calm moment (storeReviewPrompter's watchCalmMoments).
//
// The chosen stars are the brand orange, not yellow.
//
// RideCompleteView renders for real against a fake backend that takes the
// review over HTTP.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { colors } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { STORE_REVIEW_CALM_MS, STORE_REVIEW_KEY, STORE_REVIEW_PENDING_KEY, watchCalmMoments } from '@/lib/storeReviewPrompter';
import { isRiderCalm, setHomeFocusedForStoreReview, subscribeRiderCalm } from '@/lib/storeReview';
import { RideCompleteView } from '@/components/RideCompleteView';

// jsdom has no layout engine. Deliver native layout events in either order
// while keeping the actual rating controls and ScrollView mounted.
type LayoutProps = {
  onLayout?: (event: { nativeEvent: { layout: { y: number; height: number } } }) => void;
  onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
  onScrollBeginDrag?: () => void;
};
const layout = vi.hoisted(() => ({ list: {} as LayoutProps, stars: {} as LayoutProps, comment: {} as LayoutProps }));
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  const { createElement, forwardRef } = await import('react');
  return {
    ...rn,
    ScrollView: forwardRef<import('react-native').ScrollView, import('react-native').ScrollViewProps>((props, ref) => {
      if (props.testID === 'ride-complete-scroll') layout.list = props as LayoutProps;
      return createElement(rn.ScrollView, { ...props, ref });
    }),
    View: forwardRef<import('react-native').View, import('react-native').ViewProps>((props, ref) => {
      if (props.accessibilityRole === 'radiogroup') layout.stars = props as LayoutProps;
      if (props.testID === 'rating-comment') layout.comment = props as LayoutProps;
      return createElement(rn.View, { ...props, ref });
    }),
  };
});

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
  tip_amount: 0,
  share_token: null,
  cancellation_fee_cup: 0,
  cancellation_fee_trc: 0,
  completed_at: new Date().toISOString(),
  created_at: new Date().toISOString(),
};

const RIDE_WITH_DRIVER = {
  ...COMPLETED_RIDE,
  driver_user_id: '66666666-6666-4666-8666-666666666666',
  driver_name: 'Ana Pérez',
  driver_avatar_url: null,
  driver_rating: 4.9,
  driver_phone: null,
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

function reviewInserts() {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/reviews'));
}

/** The star that gives `count` stars ("5 estrellas", ride.rate_stars_other). */
function star(count: number): HTMLElement {
  const label = count === 1 ? t('ride.rate_stars_one', { count }) : t('ride.rate_stars_other', { count });
  const el = document.querySelector<HTMLElement>(`[role="radio"][aria-label="${label}"]`);
  if (!el) throw new Error(`no star ${count}`);
  return el;
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/reviews', (req) =>
    req.method === 'POST' ? json({ ...(req.body as object), id: '77777777-7777-4777-8777-777777777777' }, { status: 201 }) : emptyRestResponse(req),
  );
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(COMPLETED_RIDE as never);
  useRideStore.getState().setRideWithDriver(RIDE_WITH_DRIVER as never);
  useRideStore.getState().setFlowStep('completed');
});

afterEach(() => {
  vi.useRealTimers();
  setHomeFocusedForStoreReview(false);
});

describe('TG-330 rating visibility when the fixed actions grow', () => {
  const place = (props: LayoutProps, y: number, height: number) =>
    props.onLayout?.({ nativeEvent: { layout: { y, height } } });

  async function choose() {
    layout.comment = {};
    const { container } = await renderScreen(RideCompleteView);
    const scrollTo = vi.fn();
    const list = container.querySelector<HTMLElement>('[data-testid="ride-complete-scroll"]')!;
    Object.assign(list, { scrollTo });
    place(layout.list, 0, 464);
    place(layout.stars, 538, 44);
    layout.list.onScroll?.({ nativeEvent: { contentOffset: { y: 154 } } });
    await press(star(3));
    return scrollTo;
  }

  it.each(['list', 'comment'])('reveals the whole rating once, %s measured first', async first => {
    const scrollTo = await choose();
    const viewport = () => place(layout.list, 0, 420);
    const comment = () => place(layout.comment, 740, 110);
    (first === 'list' ? viewport : comment)();
    expect(scrollTo).not.toHaveBeenCalled();
    (first === 'list' ? comment : viewport)();
    // Content inset + comment bottom - post-selection viewport.
    expect(scrollTo).toHaveBeenCalledWith({ y: 32 + 850 - 420, animated: true });
    await press(star(3));
    await press(star(4));
    place(layout.comment, 790, 130);
    viewport();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(reviewInserts()).toHaveLength(0);
  });

  it('keeps the stars at the top when the entire form cannot fit', async () => {
    const scrollTo = await choose();
    place(layout.comment, 1080, 150);
    place(layout.list, 0, 320);
    expect(scrollTo).toHaveBeenCalledWith({ y: 32 + 538, animated: true });
  });

  it.each(['manual scroll', 'already visible'])('respects %s', async scenario => {
    const scrollTo = await choose();
    if (scenario === 'manual scroll') layout.list.onScrollBeginDrag?.();
    place(layout.comment, 740, 110);
    place(layout.list, 0, scenario === 'manual scroll' ? 420 : 850);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('rider rates the driver', { timeout: 30_000 }, () => {
  it('keeps a 5 star trip for a calm moment instead of asking the store right after', async () => {
    await renderScreen(RideCompleteView);

    await press(star(5));
    await press(getButton(t('ride.submit_review')));
    await waitFor(() => expect(reviewInserts()).toHaveLength(1));
    // Past the 1.5 s the old code waited before asking the store.
    await new Promise((resolve) => setTimeout(resolve, 1700));

    expect(await AsyncStorage.getItem(STORE_REVIEW_PENDING_KEY)).not.toBeNull();
    expect(await AsyncStorage.getItem(STORE_REVIEW_KEY)).toBeNull();
  });

  it('fills the chosen stars in the brand orange, not yellow', async () => {
    await renderScreen(RideCompleteView);

    await press(star(5));

    // Each star fills with a short animation, the fifth one last.
    const glyph = Array.from(star(5).querySelectorAll<HTMLElement>('*')).find((e) => e.textContent === '★' && !e.children.length)!;
    expect(colors.primary[500]).toBe('#FF4D00');
    await waitFor(() => expect(getComputedStyle(glyph).color).toBe('rgb(255, 77, 0)'));
  });

  it('is calm only back on the home screen, with no trip being booked or in progress', () => {
    setHomeFocusedForStoreReview(true);
    expect(isRiderCalm()).toBe(false);
    useRideStore.getState().resetAll();
    expect(isRiderCalm()).toBe(true);
    // TG-114 review: another tab (the wallet, the history) is not the home screen.
    setHomeFocusedForStoreReview(false);
    expect(isRiderCalm()).toBe(false);
    setHomeFocusedForStoreReview(true);
    useRideStore.getState().setFlowStep('selecting');
    expect(isRiderCalm()).toBe(false);
  });

  it('asks only after five calm seconds on the home screen, and another tab starts the wait over', () => {
    vi.useFakeTimers();
    useRideStore.getState().resetAll();
    setHomeFocusedForStoreReview(true);
    const ask = vi.fn(async () => true);
    const appState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    const stop = watchCalmMoments({ appState, isCalm: isRiderCalm, subscribe: subscribeRiderCalm, ask });

    vi.advanceTimersByTime(1_000);
    setHomeFocusedForStoreReview(false); // to the wallet tab
    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS);
    expect(ask).not.toHaveBeenCalled();
    setHomeFocusedForStoreReview(true); // back home
    vi.advanceTimersByTime(STORE_REVIEW_CALM_MS - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });
});
