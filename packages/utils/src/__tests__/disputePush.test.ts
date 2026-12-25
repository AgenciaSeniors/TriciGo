import { describe, it, expect } from 'vitest';
import { driverDisputeRoute, openedDispute, riderDisputeRoute } from '../disputePush';

const DISPUTE = 'd8560000-0000-4000-8000-000000000001';
const RIDE = 'e8560000-0000-4000-8000-000000000002';
/** What _ride_dispute_opened sends (00856), as send-push stores it. */
const data = (respondent: string, over: object = {}) => ({
  type: 'dispute_update', event: 'dispute_opened', dispute_id: DISPUTE, ride_id: RIDE, respondent, ...over,
});

describe('the push about a dispute over the person\'s ride', () => {
  it('the driver answers it in the driver app; his rider app opens its home, not a ride he drove', () => {
    expect(driverDisputeRoute(data('driver'))).toBe(`/trip/dispute-respond/${DISPUTE}`);
    expect(riderDisputeRoute(data('driver'))).toBe('/(tabs)');
  });

  it('the passenger sees the ride in the rider app; the driver app opens its home', () => {
    expect(riderDisputeRoute(data('rider'))).toBe(`/ride/${RIDE}`);
    expect(driverDisputeRoute(data('rider'))).toBe('/(tabs)');
  });

  it('ignores any other push, and ids that are not uuids', () => {
    for (const other of [undefined, null, 'dispute_opened', {}, data('driver', { event: 'support_dispute_staff' }), data('driver', { event: undefined }),
      data('admin'), data('driver', { dispute_id: '../x' }), data('driver', { ride_id: `${RIDE}/x` }), data('rider', { ride_id: null })]) {
      expect(openedDispute(other)).toBeNull();
      expect(driverDisputeRoute(other)).toBeNull();
      expect(riderDisputeRoute(other)).toBeNull();
    }
  });
});
