// ============================================================
// A whole ride on the rider's map, from "accepted" to "arrived" (TG-8).
//
// The audit of 2026-12-20 found the vehicle gone after "llegó", no route and no
// destination during the trip, and the SOS button on top of the pickup. This drives a
// ride through all its states with the positions a phone sends, and after each one
// looks at the map as the rider does: what is drawn, where it lands on the screen with
// the camera the map was given, and whether anything is on top of it.
// ============================================================

import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import {
  annotations, camera, drawing, finishStyle, hasLayer, hasSource, layOut, mapStandIn, markerView, moveCamera, paintOf, project, reduceMotion, resetMapStandIn,
  shapeOf, shownCamera, styleOf, touchMap, turnReduceMotion,
} from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { RideMapView } from '@/components/RideMapView';
import { useTripProgress } from '@/hooks/useTripProgress';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
/** The Capitolio, up Prado, round the corner, along Neptuno, and up to the Hotel Nacional. */
const CORNER = Array.from({ length: 10 }, (_, i) => {
  const angle = (i / 9) * (Math.PI / 2);
  return { latitude: 23.1378 + 0.0003 * Math.sin(angle), longitude: -82.3594 - 0.0003 * (1 - Math.cos(angle)) };
});
const ROUTE: GeoPoint[] = [
  CAPITOLIO, { latitude: 23.1365, longitude: -82.3594 }, ...CORNER,
  { latitude: 23.1385, longitude: -82.3700 }, { latitude: 23.1392, longitude: -82.3826 }, HOTEL_NACIONAL,
];
const VEDADO = { latitude: 23.1290, longitude: -82.3601 };
const APPROACH: GeoPoint[] = [VEDADO, { latitude: 23.1320, longitude: -82.3600 }, CAPITOLIO];

// A 360 dp phone: 16 of margin on each side, 40 % of the window, and the SOS button where RideActiveView puts it.
const SIZE = { width: 328, height: 320 };
const SOS_BUTTON = { top: 12, right: 12, width: 56, height: 56 };
const SOS = { x: SIZE.width - 12 - 56, y: 12, width: 56, height: 56 };
const BANNER = 72;

const lengthOf = (points: GeoPoint[]) => points.slice(1).reduce((sum, p, i) => sum + haversineDistance(points[i]!, p), 0);
/** The point at this share of the line. */
function along(points: GeoPoint[], share: number): GeoPoint {
  let left = share * lengthOf(points);
  for (let i = 1; i < points.length; i++) {
    const step = haversineDistance(points[i - 1]!, points[i]!);
    if (left <= step || i === points.length - 1) {
      const t = Math.min(1, left / step);
      return {
        latitude: points[i - 1]!.latitude + (points[i]!.latitude - points[i - 1]!.latitude) * t,
        longitude: points[i - 1]!.longitude + (points[i]!.longitude - points[i - 1]!.longitude) * t,
      };
    }
    left -= step;
  }
  return points.at(-1)!;
}
/** Metres between a point and the line. */
function offTheLine(p: GeoPoint, points: GeoPoint[]): number {
  let best = Infinity;
  for (let i = 0; i <= 4000; i++) best = Math.min(best, haversineDistance(p, along(points, i / 4000)));
  return best;
}

let setProps: (props: Record<string, unknown>) => Promise<void>;

/**
 * Long enough for any glide between two positions, and for the camera, to end, and for the driver to
 * get to the next step: a kilometre in six seconds is a GPS jump, and the map does not follow it.
 */
const settle = (ms = 30_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const map = () => document.querySelector('[aria-label="Mapa del viaje"]');

async function renderMap(initial: Record<string, unknown>) {
  let set: (p: Record<string, unknown>) => void = () => undefined;
  function Probe() {
    const [props, setState] = useState(initial);
    set = setState;
    return createElement(RideMapView, props as never);
  }
  const screen = await renderScreen(Probe);
  await layOut(map(), SIZE);
  setProps = (props) => act(async () => set({ ...initial, ...props }));
  return screen;
}

const base = {
  pickupLocation: CAPITOLIO,
  dropoffLocation: HOTEL_NACIONAL,
  routeCoordinates: ROUTE,
  vehicleType: 'auto',
  height: SIZE.height,
  cornerOverlay: SOS_BUTTON,
};

interface Step {
  name: string;
  props: Record<string, unknown>;
}
const approaching = (share: number, status = 'driver_en_route'): Step => ({
  name: `${status}, ${Math.round(share * 100)} % of the way to the pickup`,
  props: {
    rideStatus: status, driverLocation: along(APPROACH, share), driverHeading: 5, driverToPickupRoute: APPROACH,
    driverEtaMinutes: 4, routeProgress: null,
  },
});
const travelling = (share: number): Step => ({
  name: `in_progress, ${Math.round(share * 100)} % of the trip`,
  props: { rideStatus: 'in_progress', driverLocation: along(ROUTE, share), driverHeading: 300, driverToPickupRoute: null, routeProgress: share },
});
const RIDE: Step[] = [
  approaching(0, 'accepted'),
  approaching(0.3),
  approaching(0.8),
  approaching(0.98),
  { name: 'arrived_at_pickup', props: { rideStatus: 'arrived_at_pickup', driverLocation: { latitude: 23.13516, longitude: -82.35968 }, driverHeading: 0 } },
  travelling(0),
  travelling(0.12),
  travelling(0.45),
  travelling(0.8),
  travelling(0.97),
  { name: 'arrived_at_destination', props: { rideStatus: 'arrived_at_destination', driverLocation: along(ROUTE, 0.995), driverHeading: 0 } },
];

type Rect = { x: number; y: number; width: number; height: number };
const touches = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const vehicleAt = () => shapeOf('driver-marker-src').geometry!.coordinates as [number, number];
const vehiclePoint = (): GeoPoint => ({ latitude: vehicleAt()[1], longitude: vehicleAt()[0] });

/** The coordinate of a pin, whichever way it is drawn, and how far it steps aside. */
function pin(id: 'pickup' | 'dropoff'): { at: [number, number]; aside: [number, number] } | null {
  if (hasSource(id)) {
    const style = styleOf(id === 'pickup' ? 'pickup-disc' : 'dropoff-pin');
    return {
      at: shapeOf(id).geometry!.coordinates as [number, number],
      aside: (style.circleTranslate ?? style.iconTranslate ?? [0, 0]) as [number, number],
    };
  }
  const other = annotations(id)[0]?.coordinate ?? markerView(id)?.dataset.coordinate;
  return other ? { at: other.split(',').map(Number) as [number, number], aside: [0, 0] } : null;
}

/** What each marker takes up on the phone: 44 points of vehicle, 39 of disc, a drop 36 × 50 above its point. */
function boxes(): Record<string, Rect> {
  const boxAt = ({ x, y }: { x: number; y: number }, [left, right, top, bottom]: number[], [dx, dy]: number[] = [0, 0]): Rect =>
    ({ x: x + dx! - left!, y: y + dy! - top!, width: left! + right!, height: top! + bottom! });
  const result: Record<string, Rect> = { vehicle: boxAt(project(vehicleAt(), SIZE), [22, 22, 22, 22]) };
  const pickup = pin('pickup');
  const dropoff = pin('dropoff');
  if (pickup) result.pickup = boxAt(project(pickup.at, SIZE), [19.5, 19.5, 19.5, 19.5], pickup.aside);
  if (dropoff) result.dropoff = boxAt(project(dropoff.at, SIZE), [18, 18, 50, 0], dropoff.aside);
  return result;
}

/** Everything that hides a marker from the rider, in words. */
function hidden(name: string, box: Rect | undefined, banner: number): string[] {
  if (!box) return [`${name} is not drawn`];
  const problems: string[] = [];
  if (box.x < 0 || box.y < 0 || box.x + box.width > SIZE.width || box.y + box.height > SIZE.height) {
    problems.push(`${name} is cut by the edge of the map (${Math.round(box.x)}, ${Math.round(box.y)})`);
  }
  if (touches(box, SOS)) problems.push(`the SOS button is on ${name}`);
  if (banner > 0 && box.y + box.height > SIZE.height - banner) problems.push(`the banner is on ${name}`);
  return problems;
}

beforeEach(() => {
  resetMapStandIn();
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a stop added behind the driver', () => {
  // Up a street, a stop half a kilometre back: the new line goes back and passes here again.
  const north = (m: number): GeoPoint => ({ latitude: CAPITOLIO.latitude + m / 111_320, longitude: CAPITOLIO.longitude });
  const FIRST = [north(0), north(1_200), north(2_800)];
  const WITH_STOP = [north(1_200), north(700), north(2_800)];
  const TRIP = { pickupLocation: north(0), dropoffLocation: north(2_800), rideStatus: 'in_progress' };

  /** The map with the share the real trip bar gives it, as in RideActiveView. */
  async function drive() {
    let set: (state: { route: GeoPoint[]; at: GeoPoint }) => void = () => undefined;
    function Ride() {
      const [{ route, at }, setState] = useState({ route: FIRST, at: north(1_190) });
      set = setState;
      const bar = useTripProgress({
        driverLocation: at, routeCoordinates: route, totalDistanceM: 2_800, etaMinutes: 8, rideStatus: 'in_progress', dropoffLocation: north(2_800),
      });
      return createElement(RideMapView, { ...base, ...TRIP, routeCoordinates: route, driverLocation: at, routeProgress: bar.routeTravelledFraction } as never);
    }
    await renderScreen(Ride);
    await layOut(map(), SIZE);
    await finishStyle();
    await settle();
    return (route: GeoPoint[], m: number) => act(async () => set({ route, at: north(m) }));
  }

  it('is drawn: the vehicle turns to it and the way there is not taken for travelled', async () => {
    const move = await drive();
    await move(WITH_STOP, 1_200);
    await settle(3000);
    await move(WITH_STOP, 1_100);
    await settle();
    const [from] = styleOf('routeLine').lineTrimOffset as [number, number] | number[];
    expect(from).toBe(0);
    // 100 m of 2,600: the way to the stop is still ahead.
    expect((styleOf('routeLine').lineTrimOffset as number[])[1]).toBeCloseTo(100 / 2_600, 1);
    expect((shapeOf('driver-marker-src').properties as { heading: number }).heading).toBeCloseTo(180, 0);
  });
});

describe('the rider\'s own dot', () => {
  it('stays for who is not in the vehicle: they sent a package, or asked the ride for somebody else', async () => {
    await renderMap({ ...base, ...travelling(0.1).props, riderAboard: false });
    await finishStyle();
    expect(mapStandIn.puck).not.toBeNull();
  });

  it('goes away inside the vehicle: two GPS that never agree drew it over the vehicle, now here and now there', async () => {
    await renderMap({ ...base, ...approaching(0.3).props });
    await finishStyle();
    expect(mapStandIn.puck).not.toBeNull();
    await setProps(travelling(0.1).props);
    expect(mapStandIn.puck).toBeNull();
    await setProps({ rideStatus: 'arrived_at_destination', driverLocation: HOTEL_NACIONAL });
    expect(mapStandIn.puck).toBeNull();
  });
});

describe('a ride from the first state to the last', () => {
  it.each([0, BANNER])('the rider always sees the vehicle and where it is going (%i points of banner)', async (banner) => {
    // The last position is on the phone, so the map opens with it before Mapbox has a style.
    await renderMap({ ...base, ...RIDE[0]!.props, bottomOverlay: banner });
    await finishStyle();
    const problems: Record<string, string[]> = {};
    for (const step of RIDE) {
      await setProps({ ...step.props, bottomOverlay: banner });
      await settle();
      const at = boxes();
      const going = step.props.rideStatus === 'in_progress' || step.props.rideStatus === 'arrived_at_destination' ? 'dropoff' : 'pickup';
      const off = Math.round(haversineDistance(vehiclePoint(), step.props.driverLocation as GeoPoint));
      const found = [
        ...(off > 15 ? [`the vehicle is drawn ${off} m away from the driver`] : []),
        ...hidden('the vehicle', at.vehicle, banner),
        ...hidden(`the ${going}`, at[going], banner),
      ];
      if (found.length > 0) problems[step.name] = found;
    }
    expect(problems).toEqual({});
  });

  it('to another province: the vehicle and the destination are in it from the first street', async () => {
    const VARADERO = { latitude: 23.1558, longitude: -81.2404 };
    const road = [CAPITOLIO, { latitude: 23.1372, longitude: -82.3594 }, { latitude: 23.0890, longitude: -81.8800 }, VARADERO];
    await renderMap({ ...base, dropoffLocation: VARADERO, routeCoordinates: road, rideStatus: 'in_progress', driverLocation: along(road, 0.001), driverEtaMinutes: 125 });
    await finishStyle();
    await settle();
    const at = boxes();
    expect([...hidden('the vehicle', at.vehicle, 0), ...hidden('the destination', at.dropoff, 0)]).toEqual([]);
  });

  it('a small phone with large letters: the banner takes half of the map, and what is left still shows the streets', async () => {
    // 360 × 640: the map is 256 points, and the banner has two lines.
    const short = { width: 328, height: 256 };
    await renderMap({ ...base, height: short.height, bottomOverlay: 118, ...travelling(0.45).props, driverEtaMinutes: 4 });
    await layOut(map(), short);
    await finishStyle();
    const wrong: Record<string, string[]> = {};
    for (const step of [approaching(0.3), approaching(0.98), travelling(0.45), travelling(0.97), RIDE.at(-1)!]) {
      await setProps({ ...step.props, height: short.height, bottomOverlay: 118, driverEtaMinutes: 4 });
      await settle();
      const going = step.props.rideStatus === 'driver_en_route' ? CAPITOLIO : HOTEL_NACIONAL;
      const vehicle = project(vehicleAt(), short);
      const end = project([going.longitude, going.latitude], short);
      const inSight = ({ x, y }: { x: number; y: number }) => x > 0 && x < short.width && y > 0 && y < short.height - 118;
      const found = [
        ...(vehicle.zoom < 12 ? [`the map is at zoom ${vehicle.zoom.toFixed(1)}`] : []),
        ...(inSight(vehicle) ? [] : ['the vehicle is out of sight']),
        ...(inSight(end) ? [] : ['where it goes is out of sight']),
      ];
      if (found.length > 0) wrong[step.name] = found;
    }
    expect(wrong).toEqual({});
  });

  it('the SOS button is never on the pickup or on the vehicle, wherever the driver comes from', async () => {
    const from = (angle: number, metres: number): GeoPoint => ({
      latitude: CAPITOLIO.latitude + (metres * Math.cos(angle)) / 111_320,
      longitude: CAPITOLIO.longitude + (metres * Math.sin(angle)) / 102_400,
    });
    await renderMap({ ...base, rideStatus: 'accepted', driverLocation: from(0, 1450) });
    await finishStyle();
    const problems: string[] = [];
    for (const rideStatus of ['accepted', 'driver_en_route', 'arrived_at_pickup']) {
      for (let i = 0; i < 16; i++) {
        for (const metres of rideStatus === 'arrived_at_pickup' ? [4, 30] : [1450, 500, 120]) {
          const driver = from((i / 16) * 2 * Math.PI, metres);
          await setProps({ rideStatus, driverLocation: driver, driverToPickupRoute: [driver, CAPITOLIO] });
          await settle();
          const at = boxes();
          problems.push(...[...hidden('the vehicle', at.vehicle, 0), ...hidden('the pickup', at.pickup, 0)]
            .map((problem) => `${rideStatus}, ${metres} m, ${i * 22.5}°: ${problem}`));
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('nothing is lost on the way: vehicle, trip and destination are painted in every state', async () => {
    await renderMap({ ...base, ...RIDE[0]!.props });
    await finishStyle();
    const lost: Record<string, string[]> = {};
    for (const step of RIDE) {
      await setProps(step.props);
      await settle();
      const missing = ['driver-marker-icon', 'routeLine', 'routeCasing', 'dropoff-pin'].filter((id) => paintOf(id) === null);
      if (missing.length > 0) lost[step.name] = missing;
    }
    expect(lost).toEqual({});
  });

  it('the vehicle, the pins and the minutes never cover each other', async () => {
    await renderMap({ ...base, ...RIDE[0]!.props });
    await finishStyle();
    const covered: Record<string, string> = {};
    for (const step of RIDE) {
      await setProps(step.props);
      await settle();
      // What the phone tells the map about its own camera.
      await moveCamera({ zoom: project(vehicleAt(), SIZE).zoom });
      await settle();
      const all = Object.entries(boxes());
      for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
          const [a, boxA] = all[i]!;
          const [b, boxB] = all[j]!;
          // Discs and vehicles are round, and the drop is a disc on a point: compare them as such.
          const middle = (name: string, box: Rect) => ({
            x: box.x + box.width / 2, y: name === 'dropoff' ? box.y + 16 : box.y + box.height / 2, r: name === 'dropoff' ? 16 : box.width / 2,
          });
          const ma = middle(a, boxA);
          const mb = middle(b, boxB);
          const apart = Math.hypot(ma.x - mb.x, ma.y - mb.y) - ma.r - mb.r;
          if (apart < -1) covered[step.name] = `${a} and ${b}, by ${Math.round(-apart)} points`;
        }
      }
    }
    expect(covered).toEqual({});
  });
});

describe('the camera', () => {
  it('is flat and north-up in every state: the street names can be read and nothing is foreshortened', async () => {
    await renderMap({ ...base, ...RIDE[0]!.props });
    await finishStyle();
    for (const step of RIDE) {
      await setProps(step.props);
      await settle();
      expect({ step: step.name, pitch: camera().pitch, heading: camera().heading }).toEqual({ step: step.name, pitch: 0, heading: 0 });
    }
  });

  it('is right from the first frame, and then never jumps: every move is eased', async () => {
    await renderMap({ ...base, ...RIDE[0]!.props });
    expect(camera().centerCoordinate).toBeTruthy();
    expect(camera().animationDuration).toBe(0);
    await finishStyle();
    let before = JSON.stringify([camera().centerCoordinate, camera().zoomLevel]);
    for (const step of RIDE.slice(1)) {
      await setProps(step.props);
      const now = JSON.stringify([camera().centerCoordinate, camera().zoomLevel]);
      if (now !== before) {
        expect(camera().animationMode).toBe('easeTo');
        expect(camera().animationDuration).toBeGreaterThanOrEqual(800);
      }
      before = now;
      await settle();
    }
  });

  it('stays still while the vehicle moves inside the frame', async () => {
    await renderMap({ ...base, ...travelling(0.3).props });
    await finishStyle();
    await settle();
    const before = [shownCamera().centerCoordinate, shownCamera().zoomLevel];
    for (const share of [0.31, 0.32, 0.33, 0.34]) {
      await setProps(travelling(share).props);
      await settle(3000);
    }
    expect([shownCamera().centerCoordinate, shownCamera().zoomLevel]).toEqual(before);
  });

  it('waits while the rider looks around, and "Recentrar" brings the ride back', async () => {
    await renderMap({ ...base, ...travelling(0.3).props });
    await finishStyle();
    await settle();
    const before = shownCamera();
    await touchMap();
    expect(camera().centerCoordinate).toBeUndefined();
    expect(camera().bounds).toBeUndefined();
    const recenter = document.querySelector<HTMLElement>('[aria-label="Recentrar mapa"]')!;
    expect(recenter).not.toBeNull();
    await act(async () => recenter.click());
    expect(camera()).toMatchObject({ centerCoordinate: before.centerCoordinate, zoomLevel: before.zoomLevel });
  });

  it('stays on the ride when the driver\'s position is lost', async () => {
    await renderMap({ ...base, ...travelling(0.3).props });
    await finishStyle();
    await settle();
    const before = [shownCamera().centerCoordinate, shownCamera().zoomLevel];
    await setProps({ ...travelling(0.3).props, driverLocation: null });
    await settle();
    expect(camera().bounds).toBeUndefined();
    expect([shownCamera().centerCoordinate, shownCamera().zoomLevel]).toEqual(before);
  });
});

describe('what is behind the driver is not drawn', () => {
  /** Points on the screen between the vehicle and the first point of the line that is drawn. */
  function gap(id: string): number {
    const [from, to] = styleOf(id).lineTrimOffset as [number, number];
    expect(from).toBe(0);
    const start = along(ROUTE, to);
    const a = project([start.longitude, start.latitude], SIZE);
    const b = project(vehicleAt(), SIZE);
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  it('in the orange, in its casing and in the shadow, right under the vehicle', async () => {
    await renderMap({ ...base, ...travelling(0).props });
    await finishStyle();
    for (const share of [0.1, 0.2, 0.33, 0.5, 0.75, 0.9]) {
      await setProps(travelling(share).props);
      await settle();
      for (const id of ['routeLine', 'routeCasing', 'routeShadow']) {
        expect({ id, share, hidden: gap(id) < 8 }).toEqual({ id, share, hidden: true });
      }
    }
    // The pickup is behind too.
    expect(hasLayer('pickup-disc')).toBe(false);
  });

  it('in a curve: the vehicle is on the line and looks along it, with nothing left behind', async () => {
    await renderMap({ ...base, ...travelling(0.08).props });
    await finishStyle();
    const start = lengthOf(ROUTE.slice(0, 3)) / lengthOf(ROUTE);
    const end = lengthOf(ROUTE.slice(0, 12)) / lengthOf(ROUTE);
    let last = -1;
    for (let i = 0; i <= 6; i++) {
      const share = start + ((end - start) * i) / 6;
      const real = along(ROUTE, share);
      // The phone is 6 metres off the street, to one side and then to the other.
      await setProps({ ...travelling(share).props, driverLocation: { ...real, longitude: real.longitude + (i % 2 ? 6 : -6) / 102_400 } });
      await settle();
      expect(offTheLine(vehiclePoint(), ROUTE)).toBeLessThan(1.5);
      expect(gap('routeLine')).toBeLessThan(8);
      const [, to] = styleOf('routeLine').lineTrimOffset as [number, number];
      expect(to).toBeGreaterThanOrEqual(last);
      last = to;
    }
    // Out of the curve it looks west, along Neptuno.
    expect(Math.abs((shapeOf('driver-marker-src').properties!.heading as number) - 275)).toBeLessThan(15);
  });

  it('one position a kilometre away does not move the vehicle or uncover the line', async () => {
    await renderMap({ ...base, ...travelling(0.4).props });
    await finishStyle();
    await settle(3000);
    const before = { vehicle: vehicleAt(), trim: styleOf('routeLine').lineTrimOffset };
    await setProps({ ...travelling(0.4).props, driverLocation: { latitude: 23.1290, longitude: -82.3601 } });
    await settle(2000);
    expect({ vehicle: vehicleAt(), trim: styleOf('routeLine').lineTrimOffset }).toEqual(before);
    // The next one is where it should be, and the ride goes on.
    await setProps(travelling(0.42).props);
    await settle();
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.42))).toBeLessThan(5);
    expect(gap('routeLine')).toBeLessThan(8);
  });

  it('the driver goes back along the street: the vehicle goes with them, looks back, and that part is drawn again', async () => {
    // Cross-review rider-map-v4 of #2074, B1: 90 metres back in 10 metre steps, and there it stops.
    const metre = 1 / lengthOf(ROUTE);
    await renderMap({ ...base, ...travelling(0.45).props });
    await finishStyle();
    await settle();
    const looking = () => shapeOf('driver-marker-src').properties!.heading as number;
    const forward = looking();
    const back = (m: number) => ({ ...travelling(0.45 - m * metre).props, driverHeading: 0 });
    for (let m = 10; m <= 90; m += 10) {
      await setProps(back(m));
      await settle(1000);
      // It waits for the first ones to be sure, and is never far behind.
      expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.45 - m * metre))).toBeLessThanOrEqual(61);
    }
    await settle(3000);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.45 - 90 * metre))).toBeLessThan(5);
    for (const id of ['routeLine', 'routeCasing', 'routeShadow']) expect(gap(id)).toBeLessThan(8);
    expect(Math.abs(((looking() - forward + 540) % 360) - 180)).toBeGreaterThan(170);
    // And on again, to the destination.
    for (let m = 80; m >= -100; m -= 10) {
      await setProps({ ...back(m), driverHeading: forward });
      await settle(1000);
    }
    await settle(3000);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.45 + 100 * metre))).toBeLessThan(5);
    expect(Math.abs(((looking() - forward + 540) % 360) - 180)).toBeLessThan(5);
    expect(gap('routeLine')).toBeLessThan(8);
  });

  it('one position back along the street moves nothing', async () => {
    const metre = 1 / lengthOf(ROUTE);
    await renderMap({ ...base, ...travelling(0.45).props });
    await finishStyle();
    await settle();
    const before = { vehicle: vehicleAt(), trim: styleOf('routeLine').lineTrimOffset };
    await setProps(travelling(0.45 - 90 * metre).props);
    await settle(1000);
    expect({ vehicle: vehicleAt(), trim: styleOf('routeLine').lineTrimOffset }).toEqual(before);
    await setProps(travelling(0.45 + 20 * metre).props);
    await settle();
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.45 + 20 * metre))).toBeLessThan(5);
  });

  it('nor after the driver waited at a light: the last position heard is the one of one second ago, not the last that moved', async () => {
    // Cross-review of #2074, B1: 20 positions a metre around the same place, and then one 667 metres away.
    await renderMap({ ...base, ...travelling(0.4).props });
    await finishStyle();
    const here = along(ROUTE, 0.4);
    const metresNorth = (m: number) => ({ latitude: here.latitude + m / 111_320, longitude: here.longitude });
    for (let i = 0; i < 20; i++) {
      await setProps({ ...travelling(0.4).props, driverLocation: metresNorth(i % 2) });
      await settle(1000);
    }
    const before = vehicleAt();
    await setProps({ ...travelling(0.4).props, driverLocation: metresNorth(-667) });
    await settle(1000);
    expect(vehicleAt()).toEqual(before);
    // The second one from there is believed, as always.
    await setProps({ ...travelling(0.4).props, driverLocation: metresNorth(-660) });
    await settle(1000);
    expect(haversineDistance(vehiclePoint(), metresNorth(-660))).toBeLessThan(1);
  });

  it('a new route is not a new position: after a minute without signal the next one is not held back', async () => {
    const last = travelling(0.2).props;
    await renderMap({ ...base, ...last });
    await finishStyle();
    await settle(60_000);
    // The live route answers. The position is still the one of a minute ago.
    const live = [along(ROUTE, 0.2), ...ROUTE.slice(12)];
    await setProps({ ...last, routeCoordinates: live, routeProgress: 0 });
    await settle(1000);
    await setProps({ ...travelling(0.45).props, routeCoordinates: live, routeProgress: 0 });
    await settle(4500);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.45))).toBeLessThan(5);
  });

  it('a jump that nobody takes back is where the driver is, also when no other position comes', async () => {
    await renderMap({ ...base, ...travelling(0.1).props });
    await finishStyle();
    await settle(3000);
    // The driver's phone lost its signal right after: the server keeps answering with this one.
    await setProps(travelling(0.7).props);
    await settle(2000);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.1))).toBeLessThan(5);
    await settle(4000);
    // It is believed, and the vehicle is there.
    await settle();
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.7))).toBeLessThan(5);
  });

  it('on the way to the pickup too: the dashes start at the vehicle', async () => {
    await renderMap({ ...base, ...approaching(0).props });
    await finishStyle();
    await settle();
    await setProps(approaching(0.5).props);
    await settle();
    const [from, to] = styleOf('driverRouteLine').lineTrimOffset as [number, number];
    expect(from).toBe(0);
    expect(haversineDistance(along(APPROACH, to), along(APPROACH, 0.5))).toBeLessThan(25);
    expect(styleOf('driverRouteCasing').lineTrimOffset).toEqual([0, to]);
    // The trip itself has not started: it is drawn whole.
    expect(styleOf('routeLine').lineTrimOffset ?? [0, 0]).toEqual([0, 0]);
  });
});

describe('between two positions', () => {
  it('the vehicle glides along the street, through the corner, instead of cutting it', async () => {
    await renderMap({ ...base, ...travelling(0.05).props });
    await finishStyle();
    await settle();
    // Three seconds later it is past the corner.
    await setProps(travelling(0.2).props);
    const seen: GeoPoint[] = [];
    for (let i = 0; i < 20; i++) {
      await settle(150);
      seen.push(vehiclePoint());
    }
    for (const p of seen) expect(offTheLine(p, ROUTE)).toBeLessThan(2);
    // It moves all the way, not in one step.
    expect(new Set(seen.map((p) => `${p.latitude},${p.longitude}`)).size).toBeGreaterThan(8);
    await settle();
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.2))).toBeLessThan(3);
  });

  it('after a wait it moves in the time the two positions are apart, not in the time it waited', async () => {
    await renderMap({ ...base, ...travelling(0.4).props });
    await finishStyle();
    for (let i = 0; i < 20; i++) {
      await setProps({ ...travelling(0.4).props, driverLocation: { ...along(ROUTE, 0.4) } });
      await settle(1000);
    }
    await setProps(travelling(0.405).props);
    await settle(1100);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.405))).toBeLessThan(1);
  });

  it('on a route that comes back along the next street, it does not drive the whole of it to cross 100 metres', async () => {
    // Cross-review of #2074, B2: 4,550 metres of line in four seconds.
    const U: GeoPoint[] = [
      { latitude: 23.12, longitude: -82.36 }, { latitude: 23.14, longitude: -82.36 }, { latitude: 23.14, longitude: -82.359 }, { latitude: 23.12, longitude: -82.359 },
    ];
    const props = { rideStatus: 'in_progress', driverHeading: null, driverToPickupRoute: null, routeCoordinates: U, dropoffLocation: U[3] };
    await renderMap({ ...base, ...props, driverLocation: U[0], routeProgress: 0 });
    await finishStyle();
    await settle(1000);
    for (const driverLocation of [U[3]!, { ...U[3]!, latitude: 23.1201 }]) {
      await setProps({ ...props, driverLocation });
      for (let i = 0; i < 20; i++) {
        await settle(100);
        expect(haversineDistance(vehiclePoint(), U[0]!)).toBeLessThan(115);
      }
    }
    expect(haversineDistance(vehiclePoint(), U[3]!)).toBeLessThan(15);
  });

  it('opening the ride again, the position kept on the phone gives way to the first live one', async () => {
    await renderMap({ ...base, ...travelling(0.1).props, driverMarkerOpacity: 0.6 });
    await finishStyle();
    await settle(3000);
    await setProps({ ...travelling(0.7).props, driverMarkerOpacity: 1 });
    // It was drawn solid at the old place for five seconds: "here it is", and it was not.
    await settle(3000);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.7))).toBeLessThan(5);
  });

  it('the first position is where the vehicle appears: it does not fly in from somewhere', async () => {
    await renderMap({ ...base, ...travelling(0.3).props, driverLocation: null });
    await finishStyle();
    expect(hasSource('driver-marker-src')).toBe(false);
    await setProps(travelling(0.3).props);
    await settle(50);
    expect(haversineDistance(vehiclePoint(), along(ROUTE, 0.3))).toBeLessThan(2);
  });

  it('leaving the screen stops everything', async () => {
    const screen = await renderMap({ ...base, ...travelling(0.3).props });
    await finishStyle();
    await setProps(travelling(0.35).props);
    await screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

// The map of the booking, the search and the ride (TG-8) on the motion base of TG-457.
describe('with "reduce motion" on, nothing on the map moves', () => {
  const taxi = (latitude: number) => ({ driver_profile_id: 'n1', latitude, longitude: -82.361, vehicle_type: 'moto', heading: 90 });
  const looking = ['p1', 'p2', 'p3', 'p4'].map((driverId, i) => ({
    driverId, name: 'Ana', avatarUrl: null, vehicleType: 'auto', rating: 4.9, location: along(APPROACH, i / 5), joinedAt: 0,
  }));
  const STEPS: Step[] = [
    { name: 'booking', props: { routeCoordinates: null, nearbyVehicles: [taxi(23.136)], onDropoffDragEnd: () => undefined } },
    { name: 'booking, the vehicles around drove on', props: { nearbyVehicles: [taxi(23.139)], onDropoffDragEnd: () => undefined } },
    { name: 'booking, another destination', props: { nearbyVehicles: [taxi(23.139)], dropoffLocation: { latitude: 23.139, longitude: -82.3826 }, onDropoffDragEnd: () => undefined } },
    { name: 'booking, a stop', props: { nearbyVehicles: [], waypoints: [{ sort_order: 1, latitude: 23.15, longitude: -82.37 }] } },
    { name: 'search', props: { rideStatus: 'searching', searchingDrivers: looking } },
    { name: 'search, she accepted', props: { rideStatus: 'searching', searchingDrivers: looking, acceptedDriverId: 'p1' } },
    ...RIDE,
  ];
  /** Two frames to put things in their place; from there on every picture is the same. */
  async function pictures(ms = 6000) {
    await settle(150);
    const first = drawing();
    const other: string[] = [];
    for (let passed = 0; passed < ms; passed += 100) {
      await settle(100);
      const now = drawing();
      other.push(...now.filter((it, i) => it !== first[i]));
    }
    return [...new Set(other)];
  }
  const slides = () => Array.from(document.querySelectorAll<HTMLElement>('[data-layer]'))
    .flatMap((el) => Object.entries(JSON.parse(el.dataset.style!) as Record<string, { duration: number }>))
    .filter(([key]) => key.endsWith('TranslateTransition')).map(([, transition]) => transition.duration);
  const cameraMoves = (since: number) => mapStandIn.cameras.slice(since)
    .filter((c) => c.bounds || c.centerCoordinate).map((c) => [c.animationDuration, c.animationMode]);

  it('from the booking to the arrival', async () => {
    reduceMotion(true);
    await renderMap({ ...base, ...STEPS[0]!.props });
    await finishStyle();
    await settle();
    for (const step of STEPS) {
      const since = mapStandIn.cameras.length;
      await setProps(step.props);
      expect({ step: step.name, moved: await pictures() }).toEqual({ step: step.name, moved: [] });
      for (const move of cameraMoves(since)) expect({ step: step.name, move }).toEqual({ step: step.name, move: [0, 'none'] });
      // A pin that steps aside is there at once: Mapbox would slide it by itself.
      for (const slide of slides()) expect({ step: step.name, slide }).toEqual({ step: step.name, slide: 0 });
      await settle();
    }
  });

  it('turned on in the middle of a ride, what is moving stops there, and the camera stays', async () => {
    await renderMap({ ...base, ...travelling(0.12).props, nearbyVehicles: [taxi(23.136)] });
    await finishStyle();
    await settle();
    await setProps({ ...travelling(0.14).props, nearbyVehicles: [taxi(23.139)] });
    await settle(300);
    const seen = shownCamera();
    await turnReduceMotion(true);
    expect(await pictures()).toEqual([]);
    expect(shownCamera().centerCoordinate).toEqual(seen.centerCoordinate);
    expect(vehicleAt()[1]).toBeCloseTo(along(ROUTE, 0.14).latitude, 4);
  });

  it('turned on in the booking, the map the rider moved stays where it was left', async () => {
    await renderMap({ ...base });
    await finishStyle();
    await settle();
    const { bounds } = camera();
    const since = mapStandIn.cameras.length;
    await turnReduceMotion(true);
    await settle();
    for (const c of mapStandIn.cameras.slice(since)) expect(c.bounds).toBe(bounds);
  });
});
