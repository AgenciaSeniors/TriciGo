// TG-12 item 5. The phone is one hour ahead of the clock used by dispatch.
import { act, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noteServerDate, resetServerClock, serverNowMs } from '@tricigo/api/serverClock';
import type { Ride } from '@tricigo/types';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { IncomingRideCard } from '@/components/IncomingRideCard';

const id = 'e1000000-0000-4000-8000-000000000012';
const offer = (remainingMs: number) => ({
  id, status: 'searching', ride_mode: 'passenger', payment_method: 'cash', service_type: 'moto_standard',
  pickup_location: { latitude: 23.13, longitude: -82.36 }, pickup_address: 'Pickup',
  dropoff_location: { latitude: 23.14, longitude: -82.38 }, dropoff_address: 'Destination',
  estimated_fare_cup: 2500, estimated_distance_m: 3000, estimated_duration_s: 600,
  offer_expires_at: new Date(serverNowMs() + remainingMs).toISOString(),
}) as Ride;

const countdown = (seconds: number) => tr('home.offer_expires_in', { ns: 'driver', seconds });
const listeners = new Set<(s: AppStateStatus) => void>();
let state: AppStateStatus;
const onExpire = vi.fn();
const onAccept = vi.fn();
const onReject = vi.fn();
const handlers = { onExpire, onAccept, onReject, driverCustomRateCup: null, serviceConfig: null };
const show = (ms: number) => renderScreen(IncomingRideCard, { ...handlers, ride: offer(ms) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T13:00:00.500Z'));
  noteServerDate('Fri, 18 Dec 2026 12:00:00 GMT');
  installFakeSupabase().onPath('/rest/v1/', emptyRestResponse);
  listeners.clear();
  state = 'active';
  vi.spyOn(AppState, 'currentState', 'get').mockImplementation(() => state);
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetServerClock();
});

async function change(next: AppStateStatus) {
  await act(async () => {
    state = next;
    listeners.forEach(notify => notify(next));
  });
}

function expectSilentExpiry() {
  expect(onExpire.mock.calls).toEqual([[id]]);
  expect(onAccept).not.toHaveBeenCalled();
  expect(onReject).not.toHaveBeenCalled();
}

it('expires on the server deadline, once, without a refusal', async () => {
  await show(3000);
  expect(screenText()).toContain(countdown(3));
  await advance(2000);
  expect(screenText()).toContain(countdown(1));
  expect(onExpire).not.toHaveBeenCalled();
  await advance(1000);
  await advance(2000);
  await change('background');
  await change('active');
  expectSilentExpiry();
});

it.each([0, 2500])('expires immediately on resume %i ms after the deadline', async (late) => {
  await show(5000);
  await change('background');
  // Android can suspend the interval. Move wall time without running any ticks.
  vi.setSystemTime(Date.now() + 5000 + late);
  expect(onExpire).not.toHaveBeenCalled();
  await change('active');
  expectSilentExpiry();
});

it('recomputes the time remaining when returning early', async () => {
  await show(5000);
  await change('background');
  vi.setSystemTime(Date.now() + 3500);
  await change('active');
  expect(screenText()).toContain(countdown(2));
  expect(onExpire).not.toHaveBeenCalled();
});

it('waits for foreground even when first mounted at zero', async () => {
  state = 'background';
  await show(0);
  await advance(1000);
  expect(onExpire).not.toHaveBeenCalled();
  await change('active');
  expectSilentExpiry();
});

it('replaces the old deadline when the same ride is offered again', async () => {
  let replace!: (ride: Ride) => void;
  function Card() {
    const [ride, setRide] = useState(() => offer(2000));
    replace = setRide;
    return <IncomingRideCard {...handlers} ride={ride} />;
  }
  await renderScreen(Card);
  await advance(1000);
  await act(async () => { replace(offer(4000)); });
  await advance(1000);
  expect(screenText()).toContain(countdown(3));
  expect(onExpire).not.toHaveBeenCalled();
  await advance(3000);
  expectSilentExpiry();
});

it('does not turn a pending acceptance into a refusal on resume', async () => {
  let settle!: () => void;
  onAccept.mockImplementationOnce(() => new Promise<void>(resolve => { settle = resolve; }));
  const screen = await show(2000);
  await press(getButton(tr('home.accept', { ns: 'driver' })));
  await advance(1000);
  expect(onExpire).not.toHaveBeenCalled();
  await change('background');
  vi.setSystemTime(Date.now() + 2000);
  await change('active');
  expect(onAccept.mock.calls).toEqual([[id]]);
  expect(onReject).not.toHaveBeenCalled();
  await screen.unmount();
  await act(async () => { settle(); });
});

it('does not fire a callback after the card is removed', async () => {
  const before = vi.getTimerCount();
  const screen = await show(1000);
  await change('background');
  await screen.unmount();
  await change('active');
  await advance(2000);
  expect(onExpire).not.toHaveBeenCalled();
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBeLessThanOrEqual(before);
});

it('still permits acceptance one millisecond before a fractional deadline', async () => {
  await show(1250);
  await advance(1249);
  expect(screenText()).toContain(countdown(1));
  await press(getButton(tr('home.accept', { ns: 'driver' })));
  expect(onAccept.mock.calls).toEqual([[id]]);
  expect(onExpire).not.toHaveBeenCalled();
});

// TG-185: the card recalculates once a second, so a deadline 1250 ms from mount
// fell between two updates and the card kept offering one second.
it('expires exactly at a fractional deadline, between two updates', async () => {
  await show(1250);
  await advance(1249);
  expect(screenText()).toContain(countdown(1));
  expect(onExpire).not.toHaveBeenCalled();
  await advance(1);
  expect(screenText()).not.toContain(countdown(1));
  expectSilentExpiry();
});

it('does not still advertise a second after the deadline', async () => {
  await show(1250);
  await advance(1500);
  expect(screenText()).not.toContain(countdown(1));
  expectSilentExpiry();
});

it('does not start an acceptance after the server deadline', async () => {
  await show(1250);
  await advance(1500);
  if (!onExpire.mock.calls.length) {
    await press(getButton(tr('home.accept', { ns: 'driver' })));
  }
  expect(onAccept).not.toHaveBeenCalled();
});

it('ignores a stale press when no timer ran past the deadline', async () => {
  await show(1250);
  // Wall time moves without any timer callback, as when JS is busy.
  vi.setSystemTime(Date.now() + 1500);
  await press(getButton(tr('home.accept', { ns: 'driver' })));
  expect(onAccept).not.toHaveBeenCalled();
  expect(onReject).not.toHaveBeenCalled();
});

it('expires once when a same-ride reissue moves the deadline', async () => {
  let replace!: (ride: Ride) => void;
  function Card() {
    const [ride, setRide] = useState(() => offer(1250));
    replace = setRide;
    return <IncomingRideCard {...handlers} ride={ride} />;
  }
  await renderScreen(Card);
  await advance(500);
  await act(async () => { replace(offer(2750)); });
  // The old wake-up at 1250 ms must not retire the reissued offer.
  await advance(1000);
  expect(onExpire).not.toHaveBeenCalled();
  expect(screenText()).toContain(countdown(2));
  await advance(1750);
  expectSilentExpiry();
  await advance(3000);
  expectSilentExpiry();
});

it('re-arms the deadline wake-up on resume while time is left', async () => {
  await show(3250);
  await change('background');
  vi.setSystemTime(Date.now() + 1000);
  await change('active');
  await advance(2249);
  expect(onExpire).not.toHaveBeenCalled();
  await advance(1);
  expectSilentExpiry();
});

it('rechecks time before allowing a retry after a failed acceptance', async () => {
  onAccept.mockRejectedValueOnce(new Error('network'));
  await show(1250);
  await press(getButton(tr('home.accept', { ns: 'driver' })));
  expect(onAccept).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 1500);
  await press(getButton(tr('home.accept', { ns: 'driver' })));
  expect(onAccept).toHaveBeenCalledTimes(1);
});
