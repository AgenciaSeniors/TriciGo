import { describe, it, expect, vi, beforeEach } from 'vitest';

// The real store, with what it imports stubbed as in rideStoreOfferEvents.test.ts.
const NOW = Date.parse('2026-11-29T12:00:00.000Z');
vi.mock('@tricigo/api', () => ({ trackValidationEvent: vi.fn() }));
vi.mock('@tricigo/api/serverClock', () => ({ serverNowMs: () => NOW }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('@tricigo/utils', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { useDriverRideStore } from '../../stores/ride.store';
import { rejectOfferInBackground } from '../rejectOffer';
import type { Ride } from '@tricigo/types';

const FIRST = new Date(NOW + 60_000).toISOString();
const REARMED = new Date(NOW + 120_000).toISOString();
const offer = (expiresAt: string, fare: number) =>
  ({ id: 'r1', offer_expires_at: expiresAt, estimated_fare_cup: fare }) as unknown as Ride;

// What index.tsx hands the card, and what the card calls with the ride it rendered
// (IncomingRideCard: onReject?.(ride.id, ride.offer_expires_at ?? null)).
const reject = vi.fn((_id: string, _seen: string) => Promise.resolve('rejected'));
const handleReject = (rideId: string, seenExpiresAt: string | null) =>
  rejectOfferInBackground(rideId, seenExpiresAt, {
    dismiss: useDriverRideStore.getState().dismissRequest,
    reject,
    onError: vi.fn(),
  });
const cardTapFor = (ride: Ride) => () => handleReject(ride.id, ride.offer_expires_at ?? null);

beforeEach(() => {
  reject.mockClear();
  useDriverRideStore.setState({ incomingRequests: [], dismissedRequests: {} });
});

describe('a refusal stays bound to the card the driver tapped (cross-review R1)', () => {
  it('a repeated tap after the card closed sends the same expiry, never null', () => {
    useDriverRideStore.getState().addRequest(offer(FIRST, 2900), 'realtime');
    const tap = cardTapFor(useDriverRideStore.getState().incomingRequests[0]!);
    tap();
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    tap();
    expect(reject.mock.calls).toEqual([['r1', FIRST], ['r1', FIRST]]);
  });

  it('a callback from before a re-arm sends the old expiry, never the new one', () => {
    useDriverRideStore.getState().addRequest(offer(FIRST, 2900), 'realtime');
    const oldTap = cardTapFor(useDriverRideStore.getState().incomingRequests[0]!);
    // The rider raises the fare: a later expiry replaces the card in place (decideIncomingOffer).
    useDriverRideStore.getState().addRequest(offer(REARMED, 3190), 'realtime');
    expect(useDriverRideStore.getState().incomingRequests[0]!.offer_expires_at).toBe(REARMED);
    oldTap();
    expect(reject.mock.calls).toEqual([['r1', FIRST]]);
  });

  it('the card on screen after the re-arm sends the new expiry', () => {
    useDriverRideStore.getState().addRequest(offer(FIRST, 2900), 'realtime');
    useDriverRideStore.getState().addRequest(offer(REARMED, 3190), 'realtime');
    cardTapFor(useDriverRideStore.getState().incomingRequests[0]!)();
    expect(reject.mock.calls).toEqual([['r1', REARMED]]);
  });

  it('a card without an expiry closes and sends nothing', () => {
    useDriverRideStore.setState({ incomingRequests: [{ id: 'r1', _receivedAt: NOW } as unknown as Ride & { _receivedAt: number }] });
    cardTapFor(useDriverRideStore.getState().incomingRequests[0]!)();
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    expect(reject).not.toHaveBeenCalled();
  });
});
