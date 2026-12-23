// ============================================================
// The rider's map: how wide it is and what it frames (TG-150).
//
// Seen on an iPhone 17 (2026-12-10):
//   - "Buscando conductor" showed no map: the list centres its children, so a map with a height and no
//     width was 0 points wide;
//   - the ride detail stayed on the default centre of Havana instead of the trip. The trip's box was in
//     the camera's props for one render only; the effect that followed took it out before iOS had built
//     the map.
//
// RideMapView runs for real over the stand-in of ./mapStandIn, which keeps what the camera was given.
// The colours, the vehicles and a whole ride are in rideMapColours, rideMapVehicles and rideMapTrip.
// ============================================================

import { act, createElement, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen } from '@tricigo/screen-test/dom';
import { POI_LAYER_ID } from '@tricigo/utils';
import {
  annotations, camera, finishStyle, hasSource, layOut, mapStandIn, markerView, project, reduceMotion, resetMapStandIn, shapeOf, styleOf, touchMap,
} from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { PlacesLayer } from '@/components/PlacesLayer';
import { RideMapView } from '@/components/RideMapView';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };
// North of the whole trip, so a frame that holds it has it as its top edge.
const MALECON = { latitude: 23.1465, longitude: -82.365 };
const route = (...extra: Array<{ latitude: number; longitude: number }>) => [CAPITOLIO, ...extra, HOTEL_NACIONAL];

let setProps: (props: Record<string, unknown>) => Promise<void>;

async function renderMap(initial: Record<string, unknown>) {
  let set: (p: Record<string, unknown>) => void = () => undefined;
  await renderScreen(() => {
    const [props, setState] = useState(initial);
    set = setState;
    return createElement(RideMapView, props as never);
  });
  setProps = (props) => act(async () => set({ ...initial, ...props }));
}

beforeEach(resetMapStandIn);

const localizeLabels = () => mapStandIn.mapProps.localizeLabels;

describe('rider map label language (TG-84)', () => {
  it('updates the mounted ride map when the app language changes', async () => {
    await renderMap({});
    expect(localizeLabels()).toEqual({ locale: 'es' });

    await act(async () => { await i18n.changeLanguage('en'); });
    expect(localizeLabels()).toEqual({ locale: 'en' });
  });

  it('passes the app language to the location picker map', async () => {
    await i18n.changeLanguage('pt');
    await renderScreen(() => <ConfirmLocationScreen mode="pickup" onConfirm={vi.fn()} onClose={vi.fn()} />);

    expect(localizeLabels()).toEqual({ locale: 'pt' });
  });

  it('prefers the Portuguese place name and falls back to the default name', async () => {
    await renderScreen(() => <PlacesLayer theme="light" />);
    await act(async () => { await i18n.changeLanguage('pt'); });

    expect(styleOf(POI_LAYER_ID).textField).toEqual(['coalesce', ['get', 'name_pt'], ['get', 'name']]);
  });
});

describe('how wide the map is', () => {
  it('takes the width of its parent, also in a list that centres its children', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, height: 220 });
    const map = document.querySelector('[aria-label="Mapa del viaje"]') as HTMLElement;
    expect(getComputedStyle(map).height).toBe('220px');
    expect(getComputedStyle(map).alignSelf).toBe('stretch');
  });
});

describe('what the camera frames', () => {
  it('keeps the trip in its props: iOS builds the map after the first render', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    expect(camera().bounds).toMatchObject({
      ne: [CAPITOLIO.longitude, HOTEL_NACIONAL.latitude],
      sw: [HOTEL_NACIONAL.longitude, CAPITOLIO.latitude],
    });
  });

  it('leaves the rider free to zoom in', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    expect(camera()).not.toHaveProperty('maxZoomLevel');
  });

  it('a new route for the same trip does not move the camera (BUG-286)', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    const before = camera().bounds;
    expect(before).toBeTruthy();
    await setProps({ routeCoordinates: route({ latitude: 23.2, longitude: -82.4 }) });
    expect(camera().bounds).toEqual(before);
  });

  it('another destination is framed', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    await setProps({ dropoffLocation: COPPELIA });
    expect(camera().bounds?.sw[0]).toBe(COPPELIA.longitude);
  });

  // TG-106: a stop is part of the trip. Adding or removing one frames the trip again.
  it('a stop added to the trip is framed, and the trip again once it is removed', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    const before = camera().bounds;
    expect(before?.ne[1]).toBe(HOTEL_NACIONAL.latitude);
    await setProps({ waypointLocations: [MALECON] });
    expect(camera().bounds?.ne[1]).toBe(MALECON.latitude);
    await setProps({ waypointLocations: [] });
    expect(camera().bounds).toEqual(before);
  });

  it('a new route, or a new list with the same stops, does not move the camera (BUG-286)', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, waypointLocations: [MALECON] });
    const before = camera().bounds;
    expect(before?.ne[1]).toBe(MALECON.latitude);
    await setProps({ waypointLocations: [{ ...MALECON }], routeCoordinates: route(MALECON, { latitude: 23.2, longitude: -82.4 }) });
    expect(camera().bounds).toEqual(before);
  });

  it('a stop added after the follow ended does not send the camera to the whole trip', async () => {
    const trip = { pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, driverLocation: COPPELIA, rideStatus: 'in_progress' };
    await renderMap(trip);
    expect(camera().centerCoordinate).toBeTruthy();
    await setProps({ driverLocation: null, rideStatus: 'arrived_at_destination' });
    await setProps({ driverLocation: null, rideStatus: 'arrived_at_destination', waypointLocations: [MALECON] });
    expect(camera().bounds).toBeUndefined();
  });

  it('during the trip the camera keeps the driver and the destination, and a finger on the map does not send it to the whole trip', async () => {
    await renderMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      driverLocation: COPPELIA,
      rideStatus: 'in_progress',
    });
    const size = { width: 328, height: 200 };
    await layOut(document.querySelector('[aria-label="Mapa del viaje"]'), size);
    for (const place of [COPPELIA, HOTEL_NACIONAL]) {
      const { x, y } = project([place.longitude, place.latitude], size);
      expect({ x: x > 0 && x < size.width, y: y > 0 && y < size.height }).toEqual({ x: true, y: true });
    }

    await touchMap();
    expect(camera().centerCoordinate).toBeUndefined();
    expect(camera().bounds).toBeUndefined();

    // "Recentrar" moves up while the nearby banner is on the map's bottom edge.
    const recenter = () => getComputedStyle(document.querySelector('[aria-label="Recentrar mapa"]') as HTMLElement).bottom;
    expect(recenter()).toBe('14px');
    await setProps({ bottomOverlay: 90 });
    expect(recenter()).toBe('104px');
  });

  it('when the follow ends (arrived, or the driver position is lost) the camera stays where it was', async () => {
    const trip = { pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, driverLocation: COPPELIA, rideStatus: 'in_progress' };
    await renderMap(trip);
    expect(camera().centerCoordinate).toBeTruthy();

    await setProps({ driverLocation: null });
    expect(camera().bounds).toBeUndefined();
    await setProps({});
    await setProps({ rideStatus: 'arrived_at_destination' });
    expect(camera().bounds).toBeUndefined();
  });

  it('after flying to the driver who accepted, the camera does not go back to the whole trip', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, isAcceptAnimating: true, acceptedDriverLocation: COPPELIA });
    expect(camera().centerCoordinate).toBeDefined();
    await setProps({ isAcceptAnimating: false });
    expect(camera().bounds).toBeUndefined();
  });

  it('a pin that was dragged does not move the map away from the finger', async () => {
    const onDropoffDragEnd = vi.fn();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, onDropoffDragEnd });
      await finishStyle();
      // It bounces in first, drawn by a view that can: an annotation is a picture on Android.
      expect(markerView('dropoff')).not.toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      expect(markerView('dropoff')).toBeNull();
      const drag = mapStandIn.drag['dropoff-draggable']!;
      await act(async () => drag({ geometry: { coordinates: [COPPELIA.longitude, COPPELIA.latitude] } }));
      expect(onDropoffDragEnd).toHaveBeenCalledWith(COPPELIA.longitude, COPPELIA.latitude);
      await setProps({ dropoffLocation: COPPELIA });
      expect(camera().bounds).toBeUndefined();
      // Nor bounces again under the finger.
      expect(markerView('dropoff')).toBeNull();
      // TG-106: a stop added afterwards is framed, with the pin where the finger left it.
      await setProps({ dropoffLocation: COPPELIA, waypointLocations: [MALECON] });
      expect(camera().bounds?.ne[1]).toBe(MALECON.latitude);
    } finally {
      vi.useRealTimers();
    }
  });
});

// TG-8: 60 pt on every side left 30 of the 150 of the search map, and the trip was a dot in the middle.
describe('the room around the trip', () => {
  it.each([[328, 150], [328, 180], [328, 220], [328, 300], [736, 220]])('in a map of %i x %i both pins are whole and use the room there is', async (width, height) => {
    const size = { width, height };
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, height });
    const pickup = project([CAPITOLIO.longitude, CAPITOLIO.latitude], size);
    const dropoff = project([HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude], size);
    // The disc is 39 across and the drop 36 x 51, standing on its point.
    expect(Math.min(pickup.x, width - pickup.x, pickup.y, height - pickup.y)).toBeGreaterThanOrEqual(20);
    expect(Math.min(dropoff.x, width - dropoff.x)).toBeGreaterThanOrEqual(18);
    expect(dropoff.y).toBeGreaterThanOrEqual(51);
    expect(height - dropoff.y).toBeGreaterThanOrEqual(0);
    // At least one of the two directions is full: with 60 on each side the trip took 30 points of 150.
    expect(Math.max(Math.abs(pickup.x - dropoff.x) / (width - 60), Math.abs(pickup.y - dropoff.y) / (height - 90))).toBeCloseTo(1, 1);
  });
});

// TG-106: on the booking screen the address card and the sheet cover the map. The trip is fitted into the
// band between them (bookingMapPadding), not from the edges with half of it under the sheet.
describe('the band the booking leaves free', () => {

  it('fits the trip into the band it is given', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, fitPadding: { top: 191, bottom: 406 } });
    expect(camera().bounds).toMatchObject({ paddingTop: 191, paddingBottom: 406 });
  });

  it('a new band moves the camera, a change under 8 pt does not', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    await setProps({ fitPadding: { top: 191, bottom: 406 } });
    expect(camera().bounds).toMatchObject({ paddingTop: 191, paddingBottom: 406 });
    await setProps({ fitPadding: { top: 194, bottom: 400 } });
    expect(camera().bounds).toMatchObject({ paddingTop: 191, paddingBottom: 406 });
    await setProps({ fitPadding: { top: 191, bottom: 469 } });
    expect(camera().bounds).toMatchObject({ paddingTop: 191, paddingBottom: 469 });
  });

  it('"hold" keeps the last framing while there is no room (the keyboard is open)', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, fitPadding: { top: 191, bottom: 406 } });
    const before = camera().bounds;
    await setProps({ fitPadding: 'hold' });
    expect(camera().bounds).toEqual(before);
    await setProps({ fitPadding: { top: 191, bottom: 406 } });
    expect(camera().bounds).toEqual(before);
  });
});

describe('the stop markers', () => {
  const at = (n: number) => shapeOf(`stop-${n}`).geometry!.coordinates;

  it('once the first of two stops is left behind, the marker that stays shows 2 (TG-87)', async () => {
    await renderMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      waypointLocations: [MALECON, COPPELIA],
      waypointNumbers: [1, 2],
    });
    await finishStyle();
    expect(at(1)).toEqual([MALECON.longitude, MALECON.latitude]);
    expect(styleOf('stop-1-number').textField).toBe('1');

    await setProps({ waypointLocations: [COPPELIA], waypointNumbers: [2] });

    expect(hasSource('stop-1')).toBe(false);
    expect(at(2)).toEqual([COPPELIA.longitude, COPPELIA.latitude]);
    expect(styleOf('stop-2-number').textField).toBe('2');
  });
});

// The booking is the only map where a finger moves a pin, and only an annotation can be dragged.
describe('the pins the finger moves', () => {
  it('are drawn whole: Android draws one child, and React Native would hand it the dot without its disc', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, onPickupDragEnd: vi.fn(), onDropoffDragEnd: vi.fn() });
      await finishStyle();
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      expect(annotations().map(({ id, draggable, flattened }) => ({ id, draggable, flattened }))).toEqual([
        { id: 'pickup', draggable: true, flattened: false },
        { id: 'dropoff-draggable', draggable: true, flattened: false },
      ]);
      // The same pin is not on the map twice.
      expect(hasSource('pickup')).toBe(false);
      expect(hasSource('dropoff')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a phone with "reduce motion" gets the destination in its place at once', async () => {
    reduceMotion(true);
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, onDropoffDragEnd: vi.fn() });
    await finishStyle();
    expect(markerView('dropoff')).toBeNull();
    expect(annotations('dropoff-draggable')).toHaveLength(1);
  });
});
