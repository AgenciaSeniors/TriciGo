import { describe, expect, it } from 'vitest';
import { homeLastRideNet } from '../lastRideEarning';

const last = { driverId: 'p1', rideId: 'r1', netCup: 2210, seq: 5 };

describe('homeLastRideNet (TG-110 m3 B3)', () => {
  it('a read started after the close decides with the row', () => {
    expect(homeLastRideNet(last, 'p1', { driverId: 'p1', since: 5, nets: { r1: 2310 } })).toBe(2310);
  });
  it('the ride missing from that read, or without a reliable figure: nothing', () => {
    expect(homeLastRideNet(last, 'p1', { driverId: 'p1', since: 6, nets: {} })).toBeNull();
    expect(homeLastRideNet(last, 'p1', { driverId: 'p1', since: 6, nets: { r1: null } })).toBeNull();
  });
  it('a read started before the close: the figure stored at close', () => {
    expect(homeLastRideNet(last, 'p1', { driverId: 'p1', since: 4, nets: {} })).toBe(2210);
    expect(homeLastRideNet(last, 'p1', null)).toBe(2210);
  });
  it('another profile\'s ride, or a read of another profile: never', () => {
    expect(homeLastRideNet(last, 'p2', { driverId: 'p2', since: 9, nets: { r1: 2310 } })).toBeNull();
    expect(homeLastRideNet(last, 'p1', { driverId: 'p2', since: 9, nets: { r1: 999 } })).toBe(2210);
  });
});
