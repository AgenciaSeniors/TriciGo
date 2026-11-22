import { describe, expect, it } from 'vitest';
import { isTripShared, sharedByRiderKey } from '../sharedTrip';

// QA R2-06: "Viaje compartido · Dejar de compartir" with nothing shared.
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
  });

  it('one storage key per ride', () => {
    expect(sharedByRiderKey('r1')).not.toBe(sharedByRiderKey('r2'));
  });
});
