import { describe, expect, it } from 'vitest';
import { PAGE_MAP_PADDING, STEP_CHANGE_MS, boundsStop, followStop, tripViewFor } from '../mapCamera';
import { nextVehicle } from '../vehicleOnRoute';

const HERE = { latitude: 23.1352, longitude: -82.3597 };
const vehicle = nextVehicle(null, { ...HERE, heading: 40, at: 0 }, null);
const padding = { paddingTop: 72, paddingRight: 24, paddingBottom: 276, paddingLeft: 24 };
const follow = (over: object) => followStop({ status: 'in_progress', vehicle, glideMs: 700, changing: false, padding, height: 800, ...over });

describe('following the vehicle', () => {
  it('takes the time the vehicle takes, at the same pace, so the two arrive together', () => {
    expect(follow({})).toMatchObject({ animationMode: 'linearTo', animationDuration: 700, centerCoordinate: [-82.3597, 23.1352] });
    expect(follow({ changing: true })).toMatchObject({ animationMode: 'easeTo', animationDuration: STEP_CHANGE_MS });
  });

  it('goes at once where the vehicle appeared, instead of flying over the city to it', () => {
    expect(follow({ glideMs: 0 })).toMatchObject({ animationMode: 'none', animationDuration: 0 });
  });

  it('leaves the way ahead in view: the vehicle goes in the lower half of what is free', () => {
    const { paddingTop, paddingBottom } = follow({}).padding!;
    const vehicleY = (paddingTop + (800 - paddingBottom)) / 2;
    const freeTop = padding.paddingTop;
    const freeBottom = 800 - padding.paddingBottom;
    expect((vehicleY - freeTop) / (freeBottom - freeTop)).toBeCloseTo(0.65);
    // And its halo does not go under the sheet.
    expect(vehicleY + 34).toBeLessThan(freeBottom);
  });

  it('with a sheet that covers almost everything it does not turn over', () => {
    const { paddingTop, paddingBottom } = follow({ padding: { ...padding, paddingBottom: 760 } }).padding!;
    expect([paddingTop, paddingBottom]).toEqual([72, 760]);
  });

  it.each(['accepted', 'arrived_at_pickup', 'arrived_at_destination'])('looks from above when the driver is stopped (%s), and does not turn the map', (status) => {
    const stop = follow({ status });
    expect(stop.pitch).toBeLessThanOrEqual(10);
    expect(stop).not.toHaveProperty('heading');
    expect(stop.padding).toEqual(padding);
  });

  it('a step it does not know is seen as driving', () => {
    expect(tripViewFor('something_new')).toEqual(tripViewFor(null));
    expect(follow({ status: 'something_new' }).heading).toBe(40);
  });
});

describe('framing a trip nobody follows', () => {
  it('holds every point and leaves out what is not a place', () => {
    const stop = boundsStop([HERE, null, undefined, { latitude: Number.NaN, longitude: -82 }, { latitude: 23.14, longitude: -82.39 }], PAGE_MAP_PADDING);
    expect(stop).toMatchObject({ bounds: { ne: [-82.3597, 23.14], sw: [-82.39, 23.1352] }, padding: PAGE_MAP_PADDING });
  });

  it('is nothing to do with one point or none', () => {
    expect(boundsStop([], PAGE_MAP_PADDING)).toBeNull();
    expect(boundsStop([HERE, null], PAGE_MAP_PADDING)).toBeNull();
  });

  it('has room for the pin over the first point and half a disc on the sides', () => {
    expect(PAGE_MAP_PADDING.paddingTop).toBeGreaterThanOrEqual(50);
    expect(PAGE_MAP_PADDING.paddingLeft).toBeGreaterThanOrEqual(20);
  });
});
