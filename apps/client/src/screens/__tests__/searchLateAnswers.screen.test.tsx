// ============================================================
// While a driver is looked for (TG-8): the vehicles around that answer late, and the faces of the
// drivers after an accept that came to nothing.
// ============================================================
import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { nearbyService, presenceService } from '@tricigo/api';
import { finishStyle, resetMapStandIn } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) => (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));
import { useNearbyVehicles } from '@/hooks/useNearbyVehicles';
import { useSearchingDrivers } from '@/hooks/useSearchingDrivers';
import { RideMapView } from '@/components/RideMapView';
import { useRideStore } from '@/stores/ride.store';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL = { latitude: 23.1428, longitude: -82.3829 };
const PLAYA = { latitude: 23.0960, longitude: -82.4300 };
const face = (id: string, dLat = 0) => ({ driverId: id, name: id, avatarUrl: null, vehicleType: 'moto', rating: 4.8, location: { latitude: 23.136 + dLat, longitude: -82.361 }, joinedAt: 0 });

beforeEach(() => { resetMapStandIn(); useRideStore.getState().resetAll(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('the vehicles around', () => {
  it('an answer about the pickup before this one does not replace the vehicles of this one', async () => {
    vi.useFakeTimers();
    const asked: Array<{ lat: number; answer: (v: unknown) => void }> = [];
    vi.spyOn(nearbyService, 'findNearbyVehicles').mockImplementation(((p: { lat: number }) => new Promise((answer) => asked.push({ lat: p.lat, answer }))) as never);
    let shown: Array<{ driver_profile_id: string }> = [];
    let go: (p: typeof PICKUP) => void = () => undefined;
    function Probe() { const [at, set] = useState(PICKUP); go = set; shown = useNearbyVehicles(at.latitude, at.longitude) as never; return null; }
    await renderScreen(Probe);
    await act(async () => go(PLAYA));
    await act(async () => { asked[1]!.answer([{ driver_profile_id: 'in-playa' }]); });
    await act(async () => { asked[0]!.answer([{ driver_profile_id: 'in-old-havana' }]); });
    await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
    expect(shown.map((v) => v.driver_profile_id)).toEqual(['in-playa']);
  });
});

describe('the drivers who look at the ride', () => {
  function Search() {
    const { searchingDrivers, acceptedDriver, isAcceptAnimating } = useSearchingDrivers('ride-1');
    return createElement(RideMapView, {
      pickupLocation: PICKUP, dropoffLocation: HOTEL, rideStatus: 'searching', searchingDrivers, acceptedDriverId: acceptedDriver?.driverId ?? null,
      isAcceptAnimating, acceptedDriverLocation: acceptedDriver?.location ?? null, height: 220,
    } as never);
  }
  const opacityOf = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-marker="searching-driver-${id}"]`)?.firstElementChild;
    return el ? Number(getComputedStyle(el).opacity) : null;
  };
  it('the accept of a driver who lost the ride: the others can be seen again', async () => {
    vi.useFakeTimers();
    let sync: (d: unknown[]) => void = () => undefined;
    let accepted: (d: unknown) => void = () => undefined;
    vi.spyOn(presenceService, 'subscribeToSearchingDrivers').mockImplementation(((_: string, a: never, b: never) => { sync = a; accepted = b; return {}; }) as never);
    vi.spyOn(presenceService, 'unsubscribeSearch').mockImplementation(() => undefined);
    useRideStore.setState({ activeRide: { id: 'ride-1', status: 'searching' } as never });
    await renderScreen(Search);
    await finishStyle();
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await act(async () => sync([face('ana'), face('beto', 0.001)]));
    await wait(1500);
    expect([opacityOf('ana'), opacityOf('beto')]).toEqual([1, 1]);
    await act(async () => accepted(face('ana')));
    // The ride is still searching five seconds later: somebody else had it, or nobody. The screen goes back to the search.
    await wait(8000);
    expect(useRideStore.getState().acceptedDriverBroadcast).toBeNull();
    expect({ ana: opacityOf('ana'), beto: opacityOf('beto') }).toEqual({ ana: 1, beto: 1 });
  });
  it('two accepts in a row: the face on the map is the one of the second driver', async () => {
    vi.useFakeTimers();
    let sync: (d: unknown[]) => void = () => undefined;
    let accepted: (d: unknown) => void = () => undefined;
    vi.spyOn(presenceService, 'subscribeToSearchingDrivers').mockImplementation(((_: string, a: never, b: never) => { sync = a; accepted = b; return {}; }) as never);
    vi.spyOn(presenceService, 'unsubscribeSearch').mockImplementation(() => undefined);
    useRideStore.setState({ activeRide: { id: 'ride-1', status: 'searching' } as never });
    await renderScreen(Search);
    await finishStyle();
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const seen = () => ({ ana: opacityOf('ana'), beto: opacityOf('beto'), caro: opacityOf('caro') });
    await act(async () => sync([face('ana'), face('beto', 0.001), face('caro', 0.002)]));
    await wait(1500);
    await act(async () => accepted(face('ana')));
    await wait(1000);
    expect(seen()).toEqual({ ana: 1, beto: 0, caro: 0 });
    await act(async () => accepted(face('beto')));
    await wait(1000);
    expect(useRideStore.getState().acceptedDriverBroadcast?.driverId).toBe('beto');
    expect(seen()).toEqual({ ana: 0, beto: 1, caro: 0 });
    // One who opens the ride after that is not shown next to them.
    await act(async () => sync([face('ana'), face('beto', 0.001), face('caro', 0.002), face('dani', 0.003)]));
    await wait(1000);
    expect({ ...seen(), dani: opacityOf('dani') }).toEqual({ ana: 0, beto: 1, caro: 0, dani: 0 });
  });
  it('two accepts: the clock of the first one does not end the second one', async () => {
    vi.useFakeTimers();
    let accepted: (d: unknown) => void = () => undefined;
    vi.spyOn(presenceService, 'subscribeToSearchingDrivers').mockImplementation(((_: string, _a: never, b: never) => { accepted = b; return {}; }) as never);
    vi.spyOn(presenceService, 'unsubscribeSearch').mockImplementation(() => undefined);
    useRideStore.setState({ activeRide: { id: 'ride-1', status: 'searching' } as never });
    await renderScreen(Search);
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await act(async () => accepted(face('ana')));
    await wait(4000);
    await act(async () => accepted(face('beto')));
    await wait(1500);
    expect(useRideStore.getState().acceptedDriverBroadcast?.driverId).toBe('beto');
  });
});
