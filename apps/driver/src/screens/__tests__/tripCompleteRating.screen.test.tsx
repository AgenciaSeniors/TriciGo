// ============================================================
// The driver's trip-complete screen with the rider's rating (TG-114).
//
// 1. One main action at a time: "Enviar calificación" and "Listo" were both
//    solid buttons, with "Omitir" between them. While the rating (or the
//    excess-distance reason) is on screen, its button is the main one and
//    "Listo" steps back; once the rating is skipped, "Listo" is the main one.
// 2. "Bloquear pasajero" sat right under "Omitir"; it is now by the rider's
//    name, with the stars between the two.
// 3. "Descargar recibo" was the first button on the screen; it is a text
//    button at the end, under the trip's result and "Listo".
// 4. The store's rating sheet came 1.5 s after the driver rated the rider.
//    A good rating now only keeps the moment for a calm one later.
// 5. The chosen stars are the brand orange, not yellow.
//
// TripCompleteView and RiderRatingSheet render for real against a fake backend.
// ============================================================

import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { midnightEmber } from '@tricigo/theme';

vi.mock('@/hooks/useDriverRide', () => ({
  useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }),
}));

// The actions differ by weight. react-native-web drops the nativewind
// classes, so this stand-in for the button shows the variant it was given.
vi.mock('@tricigo/ui/Button', async () => {
  const { Pressable, Text } = await import('react-native');
  return {
    Button: ({ title, variant = 'primary', onPress, disabled, loading }: {
      title: string;
      variant?: string;
      onPress?: () => void;
      disabled?: boolean;
      loading?: boolean;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        testID={`button-${variant}`}
        onPress={onPress}
        disabled={disabled || loading}
      >
        <Text>{title}</Text>
      </Pressable>
    ),
  };
});

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { STORE_REVIEW_KEY, STORE_REVIEW_PENDING_KEY } from '@/lib/storeReviewPrompter';
import { isDriverCalm } from '@/lib/storeReview';

const DRIVER_USER_ID = '66666666-6666-4666-8666-666666666666';
const RIDER_ID = '11111111-1111-4111-8111-111111111111';

const TRIP = {
  id: '00000000-0000-4000-8000-00000000a001',
  customer_id: RIDER_ID,
  status: 'completed',
  service_type: 'moto_standard',
  estimated_fare_cup: 4071,
  final_fare_cup: 4071,
  payment_method: 'cash',
  actual_distance_m: 5400,
  actual_duration_s: 900,
  tip_amount: 0,
  wait_time_minutes: 0,
  wait_time_charge_cup: 0,
  excess_distance_uncharged_m: 0,
} as unknown as Ride;

const t = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'driver', ...options });
const BLOCK = 'Bloquear pasajero';

let backend: FakeSupabase;

function primaryButtons(): string[] {
  return Array.from(document.querySelectorAll('[data-testid="button-primary"]')).map((el) => el.textContent ?? '');
}

function variantOf(name: string): string | null {
  return getButton(name).getAttribute('data-testid');
}

/** True when `a` comes before `b` on the screen. */
function before(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function star(count: number): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[role="radio"][aria-label="${count} ${count === 1 ? 'star' : 'stars'}"]`);
  if (!el) throw new Error(`no star ${count}`);
  return el;
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [TRIP]));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', (req) =>
    restRowsResponse(req, [{ rider_name: 'Carlos Díaz', rider_avatar_url: null, rider_rating: 4.7 }]),
  );
  backend.onPath('/rest/v1/reviews', (req) =>
    req.method === 'POST' ? json({ ...(req.body as object), id: '77777777-7777-4777-8777-777777777777' }, { status: 201 }) : emptyRestResponse(req),
  );
  useDriverStore.setState({
    profile: { user_id: DRIVER_USER_ID, total_rides_completed: 40 } as never,
    isOnline: true,
    isProfileLoaded: true,
  });
  useDriverRideStore.setState({ activeTrip: TRIP, incomingRequests: [] });
});

async function openTripComplete() {
  await renderScreen(TripCompleteView);
  await waitFor(() => getByText('Carlos Díaz'));
}

describe('driver trip complete: one main action', { timeout: 30_000 }, () => {
  it('has no second solid button next to "Enviar calificación"', async () => {
    await openTripComplete();

    expect(primaryButtons()).toEqual([]);
    expect(variantOf(t('trip.done'))).toBe('button-outline');

    await press(star(5));
    expect(primaryButtons()).toEqual([t('ride.submit_review')]);
    expect(variantOf(t('trip.done'))).toBe('button-outline');
    expect(variantOf(t('ride.skip_rating'))).toBe('button-ghost');
  });

  it('makes "Listo" the main action once the rating is skipped', async () => {
    await openTripComplete();

    await press(getButton(t('ride.skip_rating')));

    expect(primaryButtons()).toEqual([t('trip.done')]);
  });

  it('keeps "Bloquear pasajero" away from "Omitir", with the stars between them', async () => {
    await openTripComplete();

    const block = getButton(BLOCK);
    const skip = getButton(t('ride.skip_rating'));
    expect(before(block, star(1))).toBe(true);
    expect(before(star(5), skip)).toBe(true);
  });

  it('puts "Descargar recibo" at the end, as a text button under "Listo"', async () => {
    await openTripComplete();

    const receipt = getButton(t('trip.download_receipt'));
    expect(before(getByText(t('trip.trip_completed')), receipt)).toBe(true);
    expect(before(getButton(t('trip.done')), receipt)).toBe(true);
    expect(before(receipt, star(1))).toBe(false);
    expect(receipt.getAttribute('data-testid')).toBe('button-ghost');
  });
});

describe('driver trip complete: the stars', { timeout: 30_000 }, () => {
  /** The "★" glyph inside a star. */
  function glyph(count: number): HTMLElement {
    const el = Array.from(star(count).querySelectorAll<HTMLElement>('*')).find((e) => e.textContent === '★' && !e.children.length);
    if (!el) throw new Error(`no glyph in star ${count}`);
    return el;
  }

  it('fills the chosen stars in the brand orange, not yellow', async () => {
    await openTripComplete();

    await press(star(4));

    expect(midnightEmber.accent[500]).toBe('#FF4D00');
    for (const n of [1, 2, 3, 4]) expect(getComputedStyle(glyph(n)).color).toBe('rgb(255, 77, 0)');
    expect(getComputedStyle(glyph(5)).color).not.toBe('rgb(255, 77, 0)');
  });
});

describe('driver trip complete: the store rating', { timeout: 30_000 }, () => {
  it('keeps a 5 star trip for a calm moment instead of asking the store right after', async () => {
    await openTripComplete();

    await press(star(5));
    await press(getButton(t('ride.submit_review')));
    await waitFor(() => expect(backend.requests.some((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/reviews'))).toBe(true));
    // Past the 1.5 s the old code waited before asking the store.
    await new Promise((resolve) => setTimeout(resolve, 1700));

    expect(await AsyncStorage.getItem(STORE_REVIEW_PENDING_KEY)).not.toBeNull();
    expect(await AsyncStorage.getItem(STORE_REVIEW_KEY)).toBeNull();
  });

  it('is calm only off shift, with no trip and no offer waiting', () => {
    // On shift, with the completed trip still open.
    expect(isDriverCalm()).toBe(false);
    useDriverRideStore.setState({ activeTrip: null });
    expect(isDriverCalm()).toBe(false);
    useDriverStore.setState({ isOnline: false });
    expect(isDriverCalm()).toBe(true);
    useDriverRideStore.setState({ incomingRequests: [{ ...TRIP, receivedAt: Date.now() }] as never });
    expect(isDriverCalm()).toBe(false);
    useDriverRideStore.setState({ incomingRequests: [] });
    useDriverStore.setState({ isProfileLoaded: false });
    expect(isDriverCalm()).toBe(false);
  });
});
