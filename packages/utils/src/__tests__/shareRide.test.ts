import { describe, expect, it } from 'vitest';
import { buildShareUrl, isTripShared, sharedByRiderKey } from '../shareRide';

// The rule moved from the rider app (apps/client/src/lib/sharedTrip.ts) so the
// web uses the same one (TG-18, point 7). QA R2-06: "Viaje compartido · Dejar
// de compartir" showed with nothing shared.
describe('isTripShared', () => {
  it('the link the server creates on accept alone is not "shared"', () => {
    expect(isTripShared({ shareToken: 'abc', sharedByRider: false, autoShareContacts: 0 })).toBe(false);
  });

  it('shared when the rider shared the link', () => {
    expect(isTripShared({ shareToken: 'abc', sharedByRider: true, autoShareContacts: 0 })).toBe(true);
  });

  it('shared when trusted contacts get the link automatically', () => {
    expect(isTripShared({ shareToken: 'abc', sharedByRider: false, autoShareContacts: 2 })).toBe(true);
  });

  it('never without a link (revoked)', () => {
    expect(isTripShared({ shareToken: null, sharedByRider: true, autoShareContacts: 2 })).toBe(false);
    expect(isTripShared({ shareToken: undefined, sharedByRider: true, autoShareContacts: 0 })).toBe(false);
    expect(isTripShared({ shareToken: '', sharedByRider: true, autoShareContacts: 0 })).toBe(false);
  });
});

describe('sharedByRiderKey', () => {
  it('is the key the app has always stored, one per ride', () => {
    // Changing it would forget every mark already stored on the riders' phones.
    expect(sharedByRiderKey('r1')).toBe('tricigo_ride_shared:r1');
    expect(sharedByRiderKey('r1')).not.toBe(sharedByRiderKey('r2'));
  });
});

describe('buildShareUrl', () => {
  it('points at the public tracking page', () => {
    expect(buildShareUrl('tok123')).toBe('https://tricigo.com/track/share/tok123');
  });
});
