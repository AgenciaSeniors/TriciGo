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
// RideMapView runs for real; @rnmapbox/maps (native) is a stand-in that keeps what the camera was given.
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';

installFakeLayout();
import { POI_LAYER_ID } from '@tricigo/utils';

type Camera = { bounds?: { ne: number[]; sw: number[]; paddingTop: number; paddingBottom: number }; centerCoordinate?: number[] };
const mapbox = vi.hoisted(() => ({
  cameras: [] as Record<string, unknown>[],
  touch: undefined as undefined | (() => void),
  drag: {} as Record<string, (payload: unknown) => void>,
  localizeLabels: undefined as { locale: string } | undefined,
  placesTextField: undefined as unknown,
  ornaments: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/mapbox', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const React = await import('react');
  const Nothing = () => null;
  // Android draws a PointAnnotation's children into a bitmap once and keeps it until the size changes
  // (RNMBXPointAnnotation.kt): a stop marker keeps what it showed when it first mounted.
  const StopPin = ({ id, coordinate, children }: { id: string; coordinate: number[]; children?: ReactNode }) => {
    const [bitmap] = React.useState(() => children);
    return createElement('div', { 'data-stop-pin': id, 'data-coordinate': coordinate.join(',') }, bitmap);
  };
  const parts: Record<string, unknown> = {
    MapView: ({ children, onTouchStart, localizeLabels, logoEnabled, attributionEnabled, logoPosition, attributionPosition }: {
      children?: ReactNode;
      onTouchStart?: () => void;
      localizeLabels?: { locale: string };
      logoEnabled?: boolean;
      attributionEnabled?: boolean;
      logoPosition?: { bottom: number; left: number };
      attributionPosition?: { bottom: number; left: number };
    }) => {
      mapbox.ornaments.push({ logoEnabled, attributionEnabled, logoPosition, attributionPosition });
      mapbox.touch = onTouchStart;
      mapbox.localizeLabels = localizeLabels;
      return createElement('div', null, children);
    },
    Camera: (props: Record<string, unknown>) => {
      mapbox.cameras.push(props);
      return null;
    },
    PointAnnotation: (props: { id: string; coordinate: number[]; children?: ReactNode; onDragEnd?: (payload: unknown) => void }) => {
      if (props.onDragEnd) mapbox.drag[props.id] = props.onDragEnd;
      return props.id.startsWith('waypoint-') ? createElement(StopPin, props) : null;
    },
    SymbolLayer: ({ id, style }: { id: string; style?: { textField?: unknown } }) => {
      if (id === POI_LAYER_ID) mapbox.placesTextField = style?.textField;
      return null;
    },
    StyleURL: {},
  };
  const MapboxGL = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) });
  return { ...original, getMapboxGL: () => MapboxGL, ensureMapboxToken: () => undefined };
});

import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { PlacesLayer } from '@/components/PlacesLayer';
import { RideMapView } from '@/components/RideMapView';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };
// North of the whole trip, so a frame that holds it has it as its top edge.
const MALECON = { latitude: 23.1465, longitude: -82.365 };
const route = (...extra: Array<{ latitude: number; longitude: number }>) => [CAPITOLIO, ...extra, HOTEL_NACIONAL];

const camera = () => mapbox.cameras.at(-1) as Camera;

let setProps: (props: Record<string, unknown>) => Promise<void>;

async function renderMap(initial: Record<string, unknown>) {
  const React = await import('react');
  let set: (p: Record<string, unknown>) => void = () => undefined;
  await renderScreen(() => {
    const [props, setState] = React.useState(initial);
    set = setState;
    return createElement(RideMapView, props as never);
  });
  setProps = (props) => act(async () => set({ ...initial, ...props }));
}

beforeEach(() => {
  mapbox.cameras.length = 0;
  mapbox.touch = undefined;
  mapbox.drag = {};
  mapbox.localizeLabels = undefined;
  mapbox.placesTextField = undefined;
  mapbox.ornaments.length = 0;
});

type Ornaments = { logoEnabled?: boolean; attributionEnabled?: boolean; logoPosition?: { bottom: number; left: number }; attributionPosition?: { bottom: number; left: number } };
const ornaments = () => mapbox.ornaments.at(-1) as Ornaments;
/** Both on, side by side on the bottom-left corner, `bottom` points up. */
function expectOrnamentsAt(bottom: number) {
  const o = ornaments();
  expect(o.logoEnabled).toBe(true);
  expect(o.attributionEnabled).toBe(true);
  expect(o.logoPosition).toEqual({ bottom, left: 8 });
  expect(o.attributionPosition?.bottom).toBe(bottom);
  expect(o.attributionPosition!.left).toBeGreaterThan(o.logoPosition!.left);
}

describe('rider map shows the Mapbox logo and attribution (TG-8)', () => {
  it('a map card (ride detail) has them on its bottom-left corner', async () => {
    await renderMap({ height: 180, pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    expectOrnamentsAt(8);
  });

  it('the active ride map lifts them above the proximity banner', async () => {
    await renderMap({ height: 320, bottomOverlay: 76, pickupLocation: CAPITOLIO });
    expectOrnamentsAt(84);
    await setProps({ bottomOverlay: 0 });
    expectOrnamentsAt(8);
  });

  it('the booking map puts them above what the screen measured, apart from the camera (TG8-03)', async () => {
    await renderMap({ fullscreen: true, pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, fitPadding: { top: 180, bottom: 316 }, ornamentsBottom: 300 });
    expectOrnamentsAt(308);
    const framed = camera().bounds;
    // The keyboard lifts the sheet (300 → 510 pt) and the camera holds its framing:
    // the logo and the "i" follow the sheet, the camera does not move.
    await setProps({ fitPadding: 'hold', ornamentsBottom: 510 });
    expectOrnamentsAt(518);
    expect(camera().bounds).toEqual(framed);
  });

  it('the location picker keeps them above the confirm button it measured (TG8-08)', async () => {
    await renderScreen(() => <ConfirmLocationScreen mode="pickup" onConfirm={vi.fn()} onClose={vi.fn()} />);
    // Android in the tests: the button bar sits 24 pt up and is at least 56 pt tall.
    expectOrnamentsAt(24 + 56 + 8);
    // "Confirmar de todos modos" at text scale 2 wraps to two lines: 128 pt.
    const bar = document.querySelector('[data-testid="confirm-bar"]')!;
    await act(async () => { await layoutView(bar, { y: 600, height: 128 }); });
    expectOrnamentsAt(24 + 128 + 8);
  });
});

describe('rider map label language (TG-84)', () => {
  it('updates the mounted ride map when the app language changes', async () => {
    await renderMap({});
    expect(mapbox.localizeLabels).toEqual({ locale: 'es' });

    await act(async () => { await i18n.changeLanguage('en'); });
    expect(mapbox.localizeLabels).toEqual({ locale: 'en' });
  });

  it('passes the app language to the location picker map', async () => {
    await i18n.changeLanguage('pt');
    await renderScreen(() => <ConfirmLocationScreen mode="pickup" onConfirm={vi.fn()} onClose={vi.fn()} />);

    expect(mapbox.localizeLabels).toEqual({ locale: 'pt' });
  });

  it('prefers the Portuguese place name and falls back to the default name', async () => {
    await renderScreen(() => <PlacesLayer isDark={false} />);
    await act(async () => { await i18n.changeLanguage('pt'); });

    expect(mapbox.placesTextField).toEqual(['coalesce', ['get', 'name_pt'], ['get', 'name']]);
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

  it('during the trip the camera follows the driver, and a finger on the map does not send it to the whole trip', async () => {
    await renderMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      driverLocation: COPPELIA,
      rideStatus: 'in_progress',
    });
    expect(camera().centerCoordinate).toEqual([COPPELIA.longitude, COPPELIA.latitude]);

    await act(async () => mapbox.touch?.());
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
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      const [drag] = Object.values(mapbox.drag);
      expect(drag).toBeTruthy();
      await act(async () => drag!({ geometry: { coordinates: [COPPELIA.longitude, COPPELIA.latitude] } }));
      expect(onDropoffDragEnd).toHaveBeenCalledWith(COPPELIA.longitude, COPPELIA.latitude);
      await setProps({ dropoffLocation: COPPELIA });
      expect(camera().bounds).toBeUndefined();
      // TG-106: a stop added afterwards is framed, with the pin where the finger left it.
      await setProps({ dropoffLocation: COPPELIA, waypointLocations: [MALECON] });
      expect(camera().bounds?.ne[1]).toBe(MALECON.latitude);
    } finally {
      vi.useRealTimers();
    }
  });
});

// TG-106: on the booking screen the address card and the sheet cover the map. The trip is fitted into the
// band between them (bookingMapPadding), not 60 pt from the edges with half of it under the sheet.
describe('the band the booking leaves free', () => {
  it('without a padding the camera keeps 60 pt on every side, as before', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    expect(camera().bounds).toMatchObject({ paddingTop: 60, paddingBottom: 60 });
  });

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
  const pins = () => Array.from(document.querySelectorAll('[data-stop-pin]')).map((pin) => ({
    coordinate: pin.getAttribute('data-coordinate'),
    label: pin.textContent,
  }));

  it('once the first of two stops is left behind, the marker that stays shows 2 (TG-87)', async () => {
    await renderMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      waypointLocations: [MALECON, COPPELIA],
      waypointNumbers: [1, 2],
    });
    expect(pins()).toEqual([
      { coordinate: `${MALECON.longitude},${MALECON.latitude}`, label: '1' },
      { coordinate: `${COPPELIA.longitude},${COPPELIA.latitude}`, label: '2' },
    ]);

    await setProps({ waypointLocations: [COPPELIA], waypointNumbers: [2] });

    expect(pins()).toEqual([{ coordinate: `${COPPELIA.longitude},${COPPELIA.latitude}`, label: '2' }]);
  });
});
