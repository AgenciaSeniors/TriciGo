// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Cross-review R1-03 (round 6): the stops of ride A must not show for ride B.

const calls: Array<{ rideId: string; resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
const reconnect = vi.hoisted(() => new Set<() => void>());
vi.mock('@tricigo/api', () => ({
  onDeviceReconnect: (listener: () => void) => { reconnect.add(listener); return () => { reconnect.delete(listener); }; },
  rideService: {
    getRideWaypoints: vi.fn((rideId: string) => new Promise((resolve, reject) => calls.push({ rideId, resolve, reject }))),
  },
}));

import { useRideStops, useStopPoints } from '../useRideStops';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest: Array<{ address: string; label: string }> = [];
function Probe(props: { rideId: string }) {
  latest = useRideStops(props.rideId, (n) => `Parada ${n}`);
  return null;
}

let root: Root;
beforeEach(() => {
  calls.length = 0;
  latest = [];
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('useRideStops', () => {
  it('shows the stops of the ride it loaded', async () => {
    act(() => root.render(React.createElement(Probe, { rideId: 'ride-A' })));
    await act(async () => { calls[0]!.resolve([{ sort_order: 1, address: 'Stop of ride A' }]); });
    expect(latest).toEqual([{ address: 'Stop of ride A', label: 'Parada 1' }]);
  });

  it('another ride never shows the previous stops, while loading or after an error', async () => {
    act(() => root.render(React.createElement(Probe, { rideId: 'ride-A' })));
    await act(async () => { calls[0]!.resolve([{ sort_order: 1, address: 'Stop of ride A' }]); });

    act(() => root.render(React.createElement(Probe, { rideId: 'ride-B' })));
    expect(latest).toEqual([]);

    await act(async () => { calls[1]!.reject(new Error('offline')); });
    expect(latest).toEqual([]);
  });

  it('the list read before a cut does not stay when the newer one comes', async () => {
    act(() => root.render(React.createElement(Probe, { rideId: 'ride-A' })));
    act(() => { for (const listener of [...reconnect]) listener(); });
    expect(calls).toHaveLength(2);
    await act(async () => { calls[0]!.resolve([{ sort_order: 1, address: 'One' }]); });
    await act(async () => { calls[1]!.resolve([{ sort_order: 1, address: 'One' }, { sort_order: 2, address: 'Two' }]); });
    expect(latest.map((stop) => stop.address)).toEqual(['One', 'Two']);
  });

  it('asks again for the stops it could not read, and stops asking when it has them', async () => {
    vi.useFakeTimers();
    act(() => root.render(React.createElement(Probe, { rideId: 'ride-A' })));
    await act(async () => { calls[0]!.reject(new Error('offline')); });
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(calls).toHaveLength(2);
    // Still without signal: it waits longer each time.
    await act(async () => { calls[1]!.reject(new Error('offline')); });
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(calls).toHaveLength(2);
    await act(async () => { vi.advanceTimersByTime(3000); });
    await act(async () => { calls[2]!.resolve([{ sort_order: 1, address: 'Stop of ride A' }]); });
    expect(latest).toEqual([{ address: 'Stop of ride A', label: 'Parada 1' }]);
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(calls).toHaveLength(3);
  });

  it('does not ask again for a ride that is no longer on screen', async () => {
    vi.useFakeTimers();
    act(() => root.render(React.createElement(Probe, { rideId: 'ride-A' })));
    await act(async () => { calls[0]!.reject(new Error('offline')); });
    act(() => root.render(React.createElement(Probe, { rideId: 'ride-B' })));
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(calls.filter(({ rideId }) => rideId === 'ride-A')).toHaveLength(1);
  });
});

describe('useStopPoints', () => {
  // The search counts seconds: with a new list every time, the whole map was drawn again twice a second.
  it('is the same list while the places are the same, and leaves out a stop without one', () => {
    const at = (latitude: number) => ({ id: String(latitude), label: '', address: '', location: { latitude, longitude: -82.37 } });
    const lists: unknown[] = [];
    function Points(props: { stops: ReturnType<typeof at>[] }) { lists.push(useStopPoints(props.stops as never)); return null; }
    const show = (...stops: ReturnType<typeof at>[]) => act(() => root.render(React.createElement(Points, { stops })));
    show(at(23.13), at(NaN));
    show(at(23.13), at(NaN));
    expect(lists[0]).toEqual([{ latitude: 23.13, longitude: -82.37 }]);
    expect(lists[1]).toBe(lists[0]);
    show(at(23.13), at(23.14));
    expect(lists[2]).toHaveLength(2);
  });
});
