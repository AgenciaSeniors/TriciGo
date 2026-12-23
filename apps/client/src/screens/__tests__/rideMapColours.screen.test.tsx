// ============================================================
// The rider's map in the brand's colours, in both themes (TG-8).
//
// The values come from packages/utils/src/mapBrand.ts, never written twice here:
// what this file checks is that they reach the map, on the right layer, in the
// right order, and that they are still there after the style loads or changes.
//
// RideMapView runs for real over the stand-in of ./mapStandIn, which loses the
// paint of a layer that joins the map while its style is loading, as the phone does.
// ============================================================

import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import {
  camelPaint, mapBasePaint, mapStyleFor, routeDashArray, MAP_PICKUP_SIZE, MAP_ROUTE, MAP_THEME, type MapThemeName,
} from '@tricigo/utils';
import { contrast, parseColour } from './colour';
import {
  finishStyle, hasLayer, height, mapStandIn, paintOf, resetMapStandIn, shapeOf, stack, styleOf,
} from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { RideMapView } from '@/components/RideMapView';
import { themeStore } from '@/stores/theme.store';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const PARQUE_CENTRAL = { latitude: 23.1372, longitude: -82.3591 };
const NEPTUNO = { latitude: 23.1385, longitude: -82.3700 };
const ROUTE = [CAPITOLIO, PARQUE_CENTRAL, NEPTUNO, HOTEL_NACIONAL];
const VEDADO = { latitude: 23.1290, longitude: -82.3601 };
const APPROACH = [VEDADO, { latitude: 23.1320, longitude: -82.3600 }, CAPITOLIO];

/** The first name the base style draws: whatever is under it leaves the streets readable. */
const NAMES = 'road-label-simple';

let setProps: (props: Record<string, unknown>) => Promise<void>;

async function renderMap(initial: Record<string, unknown>) {
  let set: (p: Record<string, unknown>) => void = () => undefined;
  function Probe() {
    const [props, setState] = useState(initial);
    set = setState;
    return createElement(RideMapView, props as never);
  }
  const screen = await renderScreen(Probe);
  setProps = (props) => act(async () => set({ ...initial, ...props }));
  return screen;
}

const theme = (scheme: MapThemeName) => act(async () => { themeStore.setState({ resolvedScheme: scheme }); });

beforeEach(() => {
  resetMapStandIn();
});
afterEach(() => {
  themeStore.setState({ resolvedScheme: 'light' });
});

const enRoute = {
  pickupLocation: CAPITOLIO,
  dropoffLocation: HOTEL_NACIONAL,
  routeCoordinates: ROUTE,
  driverToPickupRoute: APPROACH,
  driverLocation: VEDADO,
  driverHeading: 0,
  rideStatus: 'driver_en_route',
  vehicleType: 'moto',
};

describe.each<MapThemeName>(['light', 'dark'])('the map in %s', (scheme) => {
  const tokens = MAP_THEME[scheme];
  beforeEach(() => theme(scheme));

  it('is the brand\'s base: every colour of the tokens is on the style\'s own layers', async () => {
    await renderMap(enRoute);
    await finishStyle();
    expect(mapStandIn.styleURL).toBe(mapStyleFor(scheme));
    for (const layer of mapBasePaint(scheme)) {
      expect({ id: layer.id, paint: paintOf(layer.id) }).toEqual({
        id: layer.id,
        paint: expect.objectContaining(camelPaint(layer.paint)),
      });
      // The style's own layer, not a new one on top of the map.
      expect(document.querySelector(`[data-layer="${layer.id}"]`)?.getAttribute('data-existing')).toBe('yes');
    }
  });

  it('while the style loads it is covered with the colour of the land, not another grey', async () => {
    await renderMap(enRoute);
    const veil = document.querySelector<HTMLElement>('[data-testid="map-veil"]');
    expect(veil).not.toBeNull();
    expect(parseColour(getComputedStyle(veil!).backgroundColor)).toEqual(parseColour(tokens.base.land));
  });

  it('draws the trip with two opaque strokes, the dark casing under the orange', async () => {
    await renderMap(enRoute);
    await finishStyle();
    const { width, casing } = MAP_ROUTE.preview;
    expect(styleOf('routeLine')).toMatchObject({ lineColor: tokens.route.center, lineWidth: width });
    expect(styleOf('routeCasing')).toMatchObject({ lineColor: tokens.route.casing, lineWidth: casing });
    for (const id of ['routeLine', 'routeCasing']) {
      expect(styleOf(id).lineOpacity ?? 1).toBe(1);
      expect(styleOf(id).lineDasharray).toBeUndefined();
    }
    expect(height('routeCasing')).toBeLessThan(height('routeLine'));
    // The street names stay on top of the line.
    expect(height('routeShadow')).toBeGreaterThan(height('road-simple'));
    expect(height('routeLine')).toBeLessThan(height(NAMES));
  });

  it('the line is wider once the ride has started', async () => {
    await renderMap({ ...enRoute, rideStatus: 'in_progress', driverToPickupRoute: null, routeProgress: 0 });
    await finishStyle();
    expect(styleOf('routeLine')).toMatchObject({ lineWidth: MAP_ROUTE.active.width });
    expect(styleOf('routeCasing')).toMatchObject({ lineWidth: MAP_ROUTE.active.casing });
  });

  it('the driver\'s way to the pickup is dashed over a casing without gaps', async () => {
    await renderMap(enRoute);
    await finishStyle();
    const stroke = MAP_ROUTE.approach;
    expect(styleOf('driverRouteLine')).toMatchObject({
      lineColor: tokens.route.center, lineWidth: stroke.width, lineDasharray: routeDashArray(stroke),
    });
    // Round caps grow each dash by its width and close the gaps.
    expect(styleOf('driverRouteLine').lineCap).toBe('butt');
    expect(styleOf('driverRouteCasing')).toMatchObject({ lineColor: tokens.route.casing, lineWidth: stroke.casing });
    expect(styleOf('driverRouteCasing').lineDasharray).toBeUndefined();
    expect(height('driverRouteCasing')).toBeLessThan(height('driverRouteLine'));
    expect(height('driverRouteLine')).toBeLessThan(height(NAMES));
  });

  it('the pickup is the disc of the brand, at its size', async () => {
    await renderMap(enRoute);
    await finishStyle();
    const { disc, rim, dot } = MAP_PICKUP_SIZE;
    const paint = paintOf('pickup-disc')!;
    expect(paint).toMatchObject({ circleColor: tokens.pickup.disc, circleStrokeColor: tokens.pickup.rim, circleStrokeWidth: rim });
    // Mapbox draws the stroke outside the radius.
    expect(2 * ((paint.circleRadius as number) + (paint.circleStrokeWidth as number))).toBe(disc);
    expect(paintOf('pickup-dot')).toMatchObject({ circleColor: tokens.pickup.dot, circleRadius: dot / 2 });
    expect(height('pickup-disc')).toBeLessThan(height('pickup-dot'));
  });

  it('the pickup takes its room among the names: "La Habana" came out from both sides of it', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    await finishStyle();
    // Mapbox keeps symbols apart and nothing else, and the disc is two circles.
    const room = paintOf('pickup-room')!;
    expect(room).toMatchObject({ iconAllowOverlap: true });
    expect(room.iconIgnorePlacement).toBeUndefined();
    expect((room.iconSize as number) * 44).toBeCloseTo(MAP_PICKUP_SIZE.disc, 5);
    expect(room.iconOpacity as number).toBeLessThanOrEqual(0.01);
    expect(height('pickup-room')).toBeLessThan(height('pickup-disc'));
  });

  it('the destination is the orange drop, standing on its point', async () => {
    await renderMap(enRoute);
    await finishStyle();
    expect(shapeOf('dropoff').geometry?.coordinates).toEqual([HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude]);
    const paint = paintOf('dropoff-pin')!;
    expect(paint).toMatchObject({ iconAnchor: 'bottom', iconAllowOverlap: true });
    expect(mapStandIn.images.has(paint.iconImage as string)).toBe(true);
  });

  it('the stops are orange with a number that can be read', async () => {
    await renderMap({ ...enRoute, waypointLocations: [NEPTUNO, PARQUE_CENTRAL], waypointStatuses: ['current', 'pending'] });
    await finishStyle();
    for (const n of [1, 2]) {
      const disc = paintOf(`stop-${n}-disc`)!;
      const number = paintOf(`stop-${n}-number`)!;
      expect(disc.circleColor).toBe(tokens.route.center);
      expect(number.textField).toBe(String(n));
      expect(contrast(number.textColor as string, disc.circleColor as string)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the rider is a neutral dot, never the colour of a vehicle or Mapbox\'s blue', async () => {
    await renderMap(enRoute);
    await finishStyle();
    const { topImage, pulsing } = mapStandIn.puck as { topImage?: string; pulsing?: { isEnabled?: boolean; color?: string } };
    expect(topImage).toBe(`self-${scheme}`);
    expect(mapStandIn.images.has(topImage!)).toBe(true);
    // The soft halo is in the drawing. Mapbox's own pulse is blue unless it is told otherwise.
    expect(pulsing?.isEnabled).toBe(false);
  });

  it('the vehicle stands on an orange halo', async () => {
    await renderMap(enRoute);
    await finishStyle();
    expect(styleOf('driver-pulse-circle')).toMatchObject({ circleColor: tokens.halo.color, circleOpacity: tokens.halo.opacity });
    expect(height('driver-pulse-circle')).toBeLessThan(height('driver-marker-icon'));
  });
});

describe('the style loads after the map is on screen', () => {
  // The driver's last position is on the phone, so the ride opens with it at once: the
  // vehicle and the route are asked for before Mapbox has a style. On master they stay
  // without paint for the whole ride; the halo came back because its radius changes.
  it('nothing the rider needs is lost: vehicle, trip, way to the pickup, pins', async () => {
    await renderMap(enRoute);
    await finishStyle();
    const lost = ['driver-marker-icon', 'driver-pulse-circle', 'routeCasing', 'routeLine', 'driverRouteCasing', 'driverRouteLine',
      'pickup-disc', 'pickup-dot', 'dropoff-pin'].filter((id) => paintOf(id) === null);
    expect(lost).toEqual([]);
  });

  it('nor when the phone changes theme in the middle of the ride', async () => {
    await renderMap(enRoute);
    await finishStyle();
    await theme('dark');
    await finishStyle();
    const layers = [...mapBasePaint('dark').map((l) => l.id), 'driver-marker-icon', 'routeCasing', 'routeLine', 'driverRouteLine', 'pickup-disc', 'dropoff-pin'];
    expect(layers.filter((id) => paintOf(id) === null)).toEqual([]);
    expect(paintOf('routeCasing')).toMatchObject({ lineColor: MAP_THEME.dark.route.casing });
    expect(paintOf('pickup-disc')).toMatchObject({ circleColor: MAP_THEME.dark.pickup.disc });
    expect(paintOf('land')).toMatchObject({ backgroundColor: MAP_THEME.dark.base.land });
  });

  it('the vehicle is above every pin, whichever came first', async () => {
    await renderMap({ ...enRoute, dropoffLocation: null });
    await finishStyle();
    // The destination and a stop are drawn after the vehicle.
    await setProps({ dropoffLocation: HOTEL_NACIONAL, waypointLocations: [NEPTUNO] });
    const vehicle = height('driver-marker-icon');
    expect(vehicle).toBeGreaterThan(-1);
    for (const id of ['pickup-disc', 'pickup-dot', 'dropoff-pin', 'stop-1-disc', 'stop-1-number', 'routeLine']) {
      expect({ id, under: height(id) > -1 && height(id) < vehicle }).toEqual({ id, under: true });
    }
    // And no pin is under the route.
    expect(height('pickup-disc')).toBeGreaterThan(height('routeLine'));
  });

  it('the 3D buildings stay under the route, also when they are turned on during the ride', async () => {
    await renderMap(enRoute);
    await finishStyle();
    await setProps({ show3dBuildings: true });
    expect(hasLayer('tricigo-buildings')).toBe(true);
    expect(height('tricigo-buildings')).toBeGreaterThan(-1);
    expect(height('tricigo-buildings')).toBeLessThan(height('routeShadow'));
  });

  it('leaving the map does not wait for a layer that never comes', async () => {
    await renderMap({ ...enRoute, waypointLocations: [NEPTUNO] });
    await finishStyle();
    const drawn = Array.from(document.querySelectorAll<HTMLElement>('[data-layer]')).map((el) => el.dataset.layer!);
    expect(drawn.filter((id) => !stack().includes(id))).toEqual([]);
  });
});
