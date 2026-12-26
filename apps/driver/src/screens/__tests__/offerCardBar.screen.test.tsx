// ============================================================
// The countdown bar of an offer (TG-457). It used to animate its width and its
// colour with JavaScript on every frame, while the driver reads the offer and
// decides. Now it only scales and covers itself, so the interface thread does it.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { playTimings } from '@tricigo/screen-test/animated';
import { advance, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const OFFER_MS = 60_000;

const offer = () => ({
  id: 'e1000000-0000-0000-0000-000000000457',
  customer_id: 'c1000000-0000-0000-0000-000000000001',
  driver_id: null,
  service_type: 'moto_standard',
  ride_mode: 'passenger',
  status: 'searching',
  payment_method: 'cash',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1436, longitude: -82.3828 },
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2900,
  estimated_distance_m: 3000,
  estimated_duration_s: 600,
  scheduled_at: null,
  is_scheduled: false,
  offer_expires_at: new Date(Date.now() + OFFER_MS).toISOString(),
}) as unknown as Ride;

const bar = () => document.body.querySelector<HTMLElement>('[data-testid="offer-bar"]')!;
const scaleX = () => Number(/scaleX\(([-\d.e]+)\)/.exec(bar().style.transform)![1]);
const covers = () => Array.from(bar().children).map((el) => Number((el as HTMLElement).style.opacity));

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('offer countdown bar', () => {
  it('runs on the interface thread and never changes its width', async () => {
    const timing = playTimings();
    await renderScreen(IncomingRideCard, { ride: offer(), onAccept: () => {}, onReject: () => {}, driverCustomRateCup: null, serviceConfig: null });
    const countdown = timing.mock.calls.filter(([, config]) => (config.duration ?? 0) > 5_000);
    expect(countdown.length).toBeGreaterThan(0);
    for (const [, config] of countdown) expect(config.useNativeDriver).toBe(true);
    expect(bar().style.width).toBe('');
  });

  it('shrinks from the left with the time left, and warns at the end', async () => {
    playTimings();
    await renderScreen(IncomingRideCard, { ride: offer(), onAccept: () => {}, onReject: () => {}, driverCustomRateCup: null, serviceConfig: null });
    expect(getComputedStyle(bar()).transformOrigin).toMatch(/^(left|0)/);
    const start = scaleX();
    expect(start).toBeGreaterThan(0.95);
    expect(covers()).toEqual([0, 0]);

    await advance(OFFER_MS / 2);
    expect(scaleX()).toBeGreaterThan(0.4);
    expect(scaleX()).toBeLessThan(0.6);

    await advance(OFFER_MS / 2 - 3_000);
    expect(scaleX()).toBeLessThan(0.1);
    const [soon, last] = covers();
    expect(soon).toBe(1);
    expect(last).toBeGreaterThan(0.5);
  });
});
