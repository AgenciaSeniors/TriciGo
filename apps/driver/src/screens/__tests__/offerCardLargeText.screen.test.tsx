// ============================================================
// TG-109: the three money figures on the offer card with large text or on a
// small phone. They are the first thing of what scrolls, over the two buttons
// that stay in view (TG-403, driverButtonsReadable.screen.test.tsx), and none
// of their amounts breaks in two.
//
// jsdom does no layout, so these check the rules that decide it: what scrolls,
// and that every box between the card and the home gives way. The widths were
// measured in Chromium (docs/qa/tg109-cash-amount).
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useState, type ComponentType } from 'react';
import { Dimensions } from 'react-native';
import type { Ride } from '@tricigo/types';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { onlyVerticalScrollView } from '@tricigo/screen-test/layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';

vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => () => {}), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
// react-native-web drops maxFontSizeMultiplier: keep it where a test can read it.
vi.mock('react-native', async (original) => {
  const actual = await original<Record<string, unknown>>();
  const Text = actual.Text as ComponentType<Record<string, unknown>>;
  return { ...actual, Text: (props: Record<string, unknown>) => <Text {...props} dataSet={{ maxScale: props.maxFontSizeMultiplier }} /> };
});
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => {}), demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}),
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  return { ...actual, rideService: { ...actual.rideService, subscribeToNewRides: vi.fn(() => ({ unsubscribe: vi.fn() })) } };
});

import { IncomingRideCard } from '@/components/IncomingRideCard';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
const USER = '11111111-1111-4111-8111-111111111111';
const DRIVER = '22222222-2222-4222-8222-222222222222';

const offer = (over: Partial<Ride> = {}) => ({
  id: 'e1000000-0000-4000-8000-000000000109',
  customer_id: 'c1000000-0000-4000-8000-000000000001',
  driver_id: null,
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  status: 'searching',
  payment_method: 'cash',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2600,
  discount_amount_cup: 650,
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
  ...over,
}) as unknown as Ride;

const accept = () => getButton(tr('home.accept', D));
const reject = () => getButton(tr('home.reject', D));
const css = (el: Element) => getComputedStyle(el);

function phone(width: number, height: number, fontScale: number) {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height, scale: 2, fontScale } as never);
}

async function showCard(ride: Ride = offer()) {
  await renderScreen(() => (
    <IncomingRideCard ride={ride} onAccept={() => {}} onReject={() => {}} driverCustomRateCup={null} serviceConfig={null} />
  ), {});
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  useDriverStore.setState({ profile: { id: DRIVER, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true, isProfileLoaded: true });
  useAuthStore.setState({ user: { id: USER, full_name: 'QA Driver', role: 'driver' } as never, isInitialized: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  setSafeAreaInsets({ top: 0, bottom: 0 });
});

describe('the offer card on a small phone or with large text (TG-109)', { timeout: 30_000 }, () => {
  it('what the offer says scrolls; the two buttons and the time left stay out of it', async () => {
    await showCard();
    const scroll = onlyVerticalScrollView();
    for (const figure of ['net', 'cash', 'commission']) {
      expect(scroll.querySelector(`[data-testid="driver-payment-${figure}"]`), figure).toBeTruthy();
    }
    for (const text of ['El Capitolio', 'Hotel Nacional', tr('common.cash', D)]) {
      expect(scroll.textContent, text).toContain(text);
    }
    expect(scroll.contains(accept())).toBe(false);
    expect(scroll.contains(reject())).toBe(false);
    // The figure is the first thing in it, so it is what shows before scrolling.
    expect(scroll.textContent!.startsWith(tr('trip_payment.net', D).toUpperCase())).toBe(true);
  });

  it('the part that scrolls is the one that gives way, and it never stretches the card', async () => {
    await showCard();
    const scroll = onlyVerticalScrollView();
    expect(css(scroll).flexGrow).toBe('0');
    for (let el: HTMLElement = scroll, i = 0; i < 3; i++, el = el.parentElement!) {
      expect(css(el).flexShrink, `box ${i} above what scrolls`).toBe('1');
    }
  });

  it('another offer in the same card starts from its top, not where the last one was left', async () => {
    let show!: (ride: Ride) => void;
    const Card = () => {
      const [ride, setRide] = useState(offer());
      show = setRide;
      return <IncomingRideCard ride={ride} onAccept={() => {}} onReject={() => {}} driverCustomRateCup={null} serviceConfig={null} />;
    };
    await renderScreen(Card);
    const first = onlyVerticalScrollView();
    await act(async () => show(offer({ id: 'e2000000-0000-4000-8000-000000000109' })));
    expect(onlyVerticalScrollView()).not.toBe(first);
  });
});

describe('the figures with large text (TG-109)', { timeout: 30_000 }, () => {
  const cell = (figure: string) => document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)!;

  it('at 200 % the two small figures take a row each when they do not fit: «Comisión» broke in two', async () => {
    phone(320, 640, 2);
    await showCard();
    expect(css(cell('cash').parentElement!).flexWrap).toBe('wrap');
    // Two of them and their gap are wider than the 218 dp the card has inside at 320 dp.
    for (const figure of ['cash', 'commission']) expect(parseFloat(css(cell(figure)).minWidth)).toBeGreaterThan((218 - 12) / 2);
  });

  it('at the normal size they share the row, as before', async () => {
    phone(320, 640, 1);
    await showCard();
    for (const figure of ['cash', 'commission']) expect(parseFloat(css(cell(figure)).minWidth) || 0).toBe(0);
  });

  // Bricolage Bold at 36: "~12,210 CUP" is 196 dp wide (measured in Chromium), and the card has the
  // window less 102 dp inside.
  it.each([[320, 196], [360, 196], [393, 196]])('on a %s dp phone the big figure stops growing while it fits on one line', async (width, figureW) => {
    phone(width, 640, 2);
    await showCard();
    const [, figure] = [...cell('net').children] as HTMLElement[];
    const cap = Number(figure!.dataset.maxScale);
    expect(cap).toBeGreaterThan(1);
    expect(figureW * cap).toBeLessThanOrEqual(width - 102);
  });
});

describe('the offer over the home (TG-109)', { timeout: 30_000 }, () => {
  it('the card gives way inside the room under the status bar, and the other offers give way first', async () => {
    setSafeAreaInsets({ top: 24, bottom: 48 });
    useDriverRideStore.setState({ incomingRequests: [offer(), offer({ id: 'e2000000-0000-4000-8000-000000000109' })] } as never);
    await renderScreen(HomeScreen);
    // What scrolls, the card with its padding around, and the box of both offers.
    const card = document.querySelector('[data-testid="offer-details"]')!.parentElement!.parentElement!;
    const holder = card.parentElement!;
    const others = card.nextElementSibling!;
    expect(css(holder).flexShrink).toBe('1');
    // The same room above and below, so the card stays centred, but never under the status bar.
    expect([css(holder).marginTop, css(holder).marginBottom]).toEqual(['24px', '24px']);
    expect(css(card).flexShrink).toBe('1');
    expect(Number(css(others).flexShrink)).toBeGreaterThan(100);
  });
});
