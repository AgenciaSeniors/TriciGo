// ============================================================
// The popup of a saved place shows its name and address as text (TG-125).
//
// The address can come from a reverse geocode, with the name of a place from
// OSM, Overture or Foursquare. The popup is HTML built by hand, on the origin
// where the web keeps the session.
// ============================================================

import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAP_THEME, mapStyleFor, type MapThemeName } from '@tricigo/utils';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));

import SavedLocationsMap from '@/app/profile/saved-locations/SavedLocationsMap';
import { setThemePreference } from '@/lib/webTheme';
import { finishStyle, mapSize, markersOf, placeOf, resetMapbox, theMap } from './support/fakeMapbox';

beforeEach(() => {
  resetMapbox();
  setThemePreference('light');
});
afterEach(async () => {
  await cleanupScreens();
  vi.restoreAllMocks();
  setThemePreference('system');
});

it('a name or an address with HTML shows as text', async () => {
  const label = '<b>Gimnasio</b>';
  const address = 'Bar <img src=x onerror="alert(1)"> & Grill, Vedado';
  const Page = () => <SavedLocationsMap locations={[{ label, address, latitude: 23.13, longitude: -82.38 }]} />;
  await renderScreen(Page);
  await finishStyle();

  const [place] = markersOf('map-place');
  const popup = place!.popup!.element;
  expect(popup.querySelector('img, b')).toBeNull();
  expect(popup.textContent).toBe(label + address);
  // Its pin has the first letter of the name, as text too.
  expect(place!.getElement().innerHTML).toContain('>&lt;</span>');
});

describe('the saved places in the colours of the brand (TG-8)', () => {
  const PLACES = [
    { label: 'Casa', kind: 'home', address: 'Calle 23', latitude: 23.13, longitude: -82.38 },
    { label: 'Trabajo', kind: 'work', address: 'Neptuno', latitude: 23.135, longitude: -82.37 },
    { label: 'Gimnasio', kind: 'other', address: 'San Lázaro', latitude: 23.14, longitude: -82.36 },
  ];
  const faces = () => markersOf('map-place').map((m) => m.getElement());

  it.each<MapThemeName>(['light', 'dark'])('%s: the base of the brand, and home and work are icons on the neutral pin', async (theme) => {
    setThemePreference(theme);
    await renderScreen(SavedLocationsMap, { locations: PLACES });
    await finishStyle();
    expect(theMap().styles).toEqual([mapStyleFor(theme)]);
    expect(theMap().getLayer('land')!.paint!['background-color']).toBe(MAP_THEME[theme].base.land);
    expect(faces().map((el) => [el.getAttribute('aria-label'), !!el.querySelector('svg'), el.textContent])).toEqual([
      ['Casa', true, ''], ['Trabajo', true, ''], ['Gimnasio', false, 'G'],
    ]);
    // Their colours are in map.css and theme.ts: nothing is written on the pin itself.
    for (const el of faces()) expect(el.outerHTML).not.toMatch(/style=|#[0-9a-f]{3,8}|fill="(?!none)/i);
    expect(markersOf('map-place').every((m) => m.anchor === 'bottom')).toBe(true);
  });

  it('the camera shows all of them, and the one that is chosen opens its name', async () => {
    let choose!: (index: number) => void;
    function Page() {
      const [selectedIndex, set] = useState<number | null>(null);
      choose = set;
      return <SavedLocationsMap locations={PLACES} selectedIndex={selectedIndex} />;
    }
    await renderScreen(Page);
    await finishStyle();
    for (const { longitude, latitude } of PLACES) {
      const { x, y } = theMap().project([longitude, latitude]);
      expect(x > 0 && x < mapSize.width && y > 0 && y < mapSize.height).toBe(true);
    }
    await act(async () => choose(1));
    expect(faces().map((el) => el.classList.contains('map-place--selected'))).toEqual([false, true, false]);
    expect(theMap().container.querySelector('.mapboxgl-popup')!.textContent).toBe('TrabajoNeptuno');
  });

  it.each([320, 390, 1024])('no place opens under the zoom buttons, in a map %i px wide', async (width) => {
    Object.assign(mapSize, { width, height: 280 });
    await renderScreen(SavedLocationsMap, { locations: PLACES });
    await finishStyle();
    const right = Math.max(...PLACES.map((p) => theMap().project([p.longitude, p.latitude]).x));
    // The buttons are 44 px wide, 10 px from the edge; the pin, 44 px around its point.
    expect(right + 22).toBeLessThanOrEqual(width - 54);
  });

  // No phone is that narrow. The room for the buttons was wider than what was left of the map,
  // and then Mapbox does not move the camera.
  it.each([80, 100, 130])('in a map %i px wide, with less room than the buttons ask for, all of them still show', async (width) => {
    Object.assign(mapSize, { width, height: 280 });
    await renderScreen(SavedLocationsMap, { locations: PLACES });
    await finishStyle();
    const { padding } = theMap().moves.find((m) => m.kind === 'fitBounds')!.options as { padding: { left: number; right: number } };
    expect(padding.left + padding.right).toBeLessThan(width);
    for (const { longitude, latitude } of PLACES) {
      const { x } = theMap().project([longitude, latitude]);
      expect(x > 0 && x < width).toBe(true);
    }
  });

  it('with the keyboard, Enter takes the middle of the map while a point is being chosen', async () => {
    const onMapClick = vi.fn();
    await renderScreen(SavedLocationsMap, { locations: PLACES.slice(0, 1), selectMode: true, onMapClick });
    await finishStyle();
    await act(async () => { theMap().getCanvas().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })); });
    const { lat, lng } = theMap().getCenter();
    // Its pin is the page's (savedLocationsMapScroll.screen.test.tsx).
    expect(onMapClick.mock.calls).toEqual([[lat, lng]]);
  });

  // The cross of .map-frame--pick is in the middle of the box. The padding the camera kept after
  // framing the places left the center of the map 18 px under it (review of TG-8, B01).
  it.each([
    ['one place', PLACES.slice(0, 1), null],
    ['several places', PLACES, null],
    ['several places, with one chosen', PLACES, 1],
  ])('after framing %s, Enter takes the point under the cross, also once the map is moved', async (_what, locations, selectedIndex) => {
    Object.assign(mapSize, { width: 390, height: 280 });
    const onMapClick = vi.fn();
    await renderScreen(SavedLocationsMap, { locations, selectedIndex, selectMode: true, onMapClick });
    await finishStyle();
    expect(theMap().moves.map((m) => m.kind)).toContain('fitBounds');
    const enter = async () => {
      await act(async () => { theMap().getCanvas().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })); });
      const [lat, lng] = onMapClick.mock.lastCall!;
      return theMap().project([lng, lat]);
    };
    const underTheCross = ({ x, y }: { x: number; y: number }) => {
      expect(x).toBeCloseTo(390 / 2, 3);
      expect(y).toBeCloseTo(280 / 2, 3);
    };
    underTheCross(await enter());
    await act(async () => theMap().moveByHand({ center: [-82.36, 23.12], zoom: 16 }));
    underTheCross(await enter());
  });
});
