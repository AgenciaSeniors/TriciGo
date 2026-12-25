import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride, RideWithDriver } from '@tricigo/types';

vi.mock('expo-notifications', () => ({ cancelScheduledNotificationAsync: vi.fn(async () => undefined) }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined),
  },
}));

import { useRideStore } from '../ride.store';

const initial = useRideStore.getState();
const store = () => useRideStore.getState();
const completed = {
  id: 'completed-test', status: 'completed', driver_id: 'driver-test', customer_id: 'rider-test',
  version: 10, updated_at: '2026-12-14T10:00:00.000010Z', tip_amount: 0,
} as Ride;
const detail = {
  ...completed, version: 11, updated_at: '2026-12-14T10:00:00.000011Z', tip_amount: 125,
  driver_user_id: 'driver-user-test',
} as RideWithDriver;

beforeEach(() => {
  useRideStore.setState(initial, true);
  useRideStore.setState({ guestRidesEnabled: true });
  store().queueRideReview(completed);
  store().selectRide(completed.id);
});

describe.each([
  { guestRidesEnabled: true, trackingRideSlots: false },
  { guestRidesEnabled: false, trackingRideSlots: true },
  { guestRidesEnabled: false, trackingRideSlots: false },
])('completed ride copies (review v9, B1) %o', (flags) => {
  beforeEach(() => useRideStore.setState(flags));
  it('keeps a confirmed tip in the queue even if its answer arrives after switching rides', () => {
    store().setActiveRide({ id: 'other-test', status: 'searching' } as Ride);
    store().addConfirmedTip(completed.id, 125);
    expect(store().activeRide?.id).toBe('other-test');
    store().selectRide(completed.id);
    expect(store().activeRide?.tip_amount).toBe(125);
  });

  it.each(['setActiveRide', 'updateRideFromRealtime', 'setRideWithDriver', 'queueRideReview'] as const)(
    '%s reconciles the selected review and its queue, and a late queue restore cannot rewind them', (action) => {
      store()[action](detail);
      expect(store().pendingReviewsById[completed.id]?.version).toBe(11);
      expect(store().activeRide?.version).toBe(11);
      store().queueRideReview(completed);
      store().setActiveRide(completed);
      expect(store().pendingReviewsById[completed.id]?.version).toBe(11);
      expect(store().activeRide?.version).toBe(11);
    },
  );

  it.each([
    ['different ride', { id: 'other-test' }],
    ['different driver', { driver_id: 'other-driver' }],
    ['different status', { status: 'disputed' }],
    ['lower row version with a newer timestamp', { version: 10, updated_at: '2026-12-14T10:00:00.000012Z' }],
    ['older timestamp with a higher row version', { version: 12, updated_at: completed.updated_at }],
  ])('rejects a detail with %s', (_name, change) => {
    store().setRideWithDriver(detail);
    store().setRideWithDriver({ ...detail, ...change } as RideWithDriver);
    expect(store().rideWithDriver).toBe(detail);
    expect(store().activeRide).toBe(detail);
    expect(store().pendingReviewsById[completed.id]).toBe(detail);
  });
});

describe('who travelled stays with the ride that ended (TG-478)', () => {
  it('closing the last ride leaves the next booking for one person, not shared', () => {
    store().setPassengerCount(3);
    store().setShareRide(true);
    store().dismissRide(completed.id);
    expect(store().flowStep).toBe('idle');
    expect(store().draft).toMatchObject({ passengerCount: 1, shareRide: false });
  });

  it('a booking kept open beside the ride keeps its own', () => {
    store().setPassengerCount(3);
    useRideStore.setState({ bookingStep: 'selecting' });
    store().dismissRide(completed.id);
    expect(store().flowStep).toBe('selecting');
    expect(store().draft.passengerCount).toBe(3);
  });
});
