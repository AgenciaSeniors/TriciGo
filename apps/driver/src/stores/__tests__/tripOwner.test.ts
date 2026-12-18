import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';

vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(async () => undefined) }));
vi.mock('@/utils/offerEvents', () => ({ offerReceivedProps: vi.fn(), reportOfferReceived: vi.fn() }));

import { useDriverStore } from '../driver.store';
import { useDriverRideStore } from '../ride.store';
import { ownsTrip, tripOwner } from '../tripOwner';

const trip = (id: string, version = 1) => ({ id, driver_id: 'driver-a', status: 'accepted', version }) as Ride;
const signIn = (id: string) => useDriverStore.setState({ profile: { id } as never });

beforeEach(() => {
  useDriverRideStore.getState().reset();
  signIn('driver-a');
  useDriverRideStore.getState().setActiveTrip(trip('ride-a'));
});

describe('ownsTrip: each part is checked on its own', () => {
  it('the same account, ride and attempt', () => {
    const n = useDriverRideStore.getState().beginAdvance();
    const owner = tripOwner('driver-a', 'ride-a', { kind: 'step', n });
    expect(ownsTrip(owner)).toBe(true);
    // A newer snapshot of the same ride, or the button given back, does not change who it is for.
    useDriverRideStore.getState().applyServerTrip(trip('ride-a', 2), owner);
    useDriverRideStore.getState().endAdvance(n);
    expect(ownsTrip(owner)).toBe(true);
  });

  it('another account, also with the same ride still on screen', () => {
    const owner = tripOwner('driver-a', 'ride-a');
    signIn('driver-b');
    expect(ownsTrip(owner)).toBe(false);
  });

  it('nobody signed in', () => {
    const owner = tripOwner('driver-a', null);
    useDriverStore.setState({ profile: null });
    expect(ownsTrip(owner)).toBe(false);
  });

  it('another ride on screen, or none', () => {
    const owner = tripOwner('driver-a', 'ride-a');
    useDriverRideStore.getState().applyServerTrip(trip('ride-b', 9), useDriverRideStore.getState().tripTicket());
    expect(ownsTrip(owner)).toBe(false);
    // What is not about one ride (the sync, an accept) does not mind which one is on screen.
    expect(ownsTrip(tripOwner('driver-a', null))).toBe(true);
  });

  it('the same ride, back after it left the screen', () => {
    const owner = tripOwner('driver-a', 'ride-a');
    useDriverRideStore.getState().setActiveTrip(null);
    useDriverRideStore.getState().setActiveTrip(trip('ride-a', 2));
    expect(ownsTrip(owner)).toBe(false);
  });

  it('a later attempt of the same action, not of another one', () => {
    const first = tripOwner('driver-a', 'ride-a', { kind: 'cancel', n: useDriverRideStore.getState().beginAttempt('cancel') });
    useDriverRideStore.getState().beginAdvance();
    expect(ownsTrip(first)).toBe(true);
    useDriverRideStore.getState().beginAttempt('cancel');
    expect(ownsTrip(first)).toBe(false);
  });
});
