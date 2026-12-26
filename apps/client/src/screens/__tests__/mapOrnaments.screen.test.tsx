// ============================================================
// The Mapbox logo and the attribution on the maps of the rider (TG-8).
//
// Mapbox's terms want both on every map that uses its styles, in view. They were off. Here: the map of
// the ride and of its detail, and the screen of the pin. The booking, where a sheet and a card cover the
// map, is in bookingMapOrnaments, and the build for the web in webMapOrnaments.
// ============================================================

import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { MAP_ORNAMENT_MARGIN } from '@tricigo/utils';
import { finishStyle, layOut, mapStandIn, resetMapStandIn, touchMap } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { RideMapView } from '@/components/RideMapView';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };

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
const mapBox = () => document.querySelector('[aria-label="Mapa del viaje"]');

/** Both are on, in one row at the bottom left, `bottom` points up. */
function expectOrnamentsAt(bottom: number) {
  const { logoEnabled, attributionEnabled, logoPosition, attributionPosition } = mapStandIn.mapProps as {
    logoEnabled: boolean; attributionEnabled: boolean; logoPosition: { bottom: number; left: number }; attributionPosition: { bottom: number; left: number };
  };
  expect({ logoEnabled, attributionEnabled }).toEqual({ logoEnabled: true, attributionEnabled: true });
  expect(logoPosition).toEqual({ bottom, left: MAP_ORNAMENT_MARGIN });
  expect(attributionPosition.bottom).toBe(bottom);
  // The wordmark is 85 points wide.
  expect(attributionPosition.left).toBeGreaterThanOrEqual(logoPosition.left + 85);
}

beforeEach(resetMapStandIn);

describe('the map of the ride', () => {
  it('has both in its corner, also as a card', async () => {
    await renderMap({ height: 180, pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL });
    expectOrnamentsAt(MAP_ORNAMENT_MARGIN);
  });

  it('they go over the banner, and down again when it leaves', async () => {
    await renderMap({ height: 320, bottomOverlay: 98, pickupLocation: CAPITOLIO });
    expectOrnamentsAt(98 + MAP_ORNAMENT_MARGIN);
    await setProps({ bottomOverlay: 0 });
    expectOrnamentsAt(MAP_ORNAMENT_MARGIN);
  });

  it('they follow what covers the map while the camera holds its framing', async () => {
    const trip = { fullscreen: true, pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL };
    await renderMap({ ...trip, fitPadding: { top: 180, bottom: 316 }, ornamentCovers: { mapHeight: 800, top: 180, bottom: 300 } });
    expectOrnamentsAt(300 + MAP_ORNAMENT_MARGIN);
    const framed = mapStandIn.cameras.at(-1)!.bounds;
    await setProps({ fitPadding: 'hold', ornamentCovers: { mapHeight: 800, top: 180, bottom: 510 } });
    expectOrnamentsAt(510 + MAP_ORNAMENT_MARGIN);
    expect(mapStandIn.cameras.at(-1)!.bounds).toEqual(framed);
  });

  // 40 % of a phone of 568 is a map of 227: with letters at 130 % the banner takes 114.
  it.each([[227, 114, true], [256, 114, false], [338, 98, false]])('on a map of %i with a banner of %i "Recentrar" and SOS never touch', async (height, banner, beside) => {
    const SOS = { top: 12, right: 12, width: 56, height: 56 };
    await renderMap({
      height, bottomOverlay: banner, cornerOverlay: SOS, pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, driverLocation: COPPELIA, rideStatus: 'in_progress',
    });
    await layOut(mapBox(), { width: 328, height });
    await finishStyle();
    await touchMap();
    const { right, bottom, width } = getComputedStyle(document.querySelector('[aria-label="Recentrar mapa"]')!);
    const [r, b, size] = [right, bottom, width].map(Number.parseFloat) as [number, number, number];
    expect(b).toBeGreaterThanOrEqual(banner);
    const under = height - b - size >= SOS.top + SOS.height;
    expect(under || r >= SOS.right + SOS.width).toBe(true);
    expect(r > 14).toBe(beside);
    // And it does not reach the logo and the "i".
    expect(328 - r - size).toBeGreaterThan(8 + 88 + 28);
  });
});

describe('the screen of the pin', () => {
  afterEach(() => setSafeAreaInsets({ top: 0, bottom: 0 }));

  it('they are over "Confirmar", as tall as it really is', async () => {
    setSafeAreaInsets({ top: 24, bottom: 34 });
    await renderScreen(() => <ConfirmLocationScreen mode="pickup" onConfirm={vi.fn()} onClose={vi.fn()} />);
    expectOrnamentsAt(34 + 12 + 56 + MAP_ORNAMENT_MARGIN);
    // "Confirmar de todos modos" with letters at 200 %: two lines.
    await layOut(document.querySelector('[data-testid="confirm-bar"]'), { width: 328, height: 128, x: 16, y: 600 });
    expectOrnamentsAt(34 + 12 + 128 + MAP_ORNAMENT_MARGIN);
  });
});
