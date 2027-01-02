// Choosing a stop on the map in the middle of a ride (TG-8): a dialog that works
// with a finger and with the keyboard, and the address of the last point chosen.

import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CUBA_CENTER, MAP_THEME, mapStyleFor, MIN_PICK_ZOOM } from '@tricigo/utils';
import { cleanupScreens, getButton, isDisabled, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const lookups = vi.hoisted(() => [] as { lat: number; answer: (address: string | null) => void }[]);
vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  reverseGeocode: (lat: number) => new Promise((answer) => { lookups.push({ lat, answer }); }),
}));

import { StopPickerMap } from '@/app/track/[id]/StopPickerMap';
import { setThemePreference } from '@/lib/webTheme';
import { finishStyle, markersOf, onMap, placeOf, resetMapbox, theMap } from './support/fakeMapbox';

const CENTER = { latitude: 23.13, longitude: -82.38 };
const onConfirm = vi.fn();
const onClose = vi.fn();
const web = (key: string) => tr(key, { ns: 'web' });
const confirmButton = () => getButton(web('track.confirm_add_stop'));
const answer = (n: number, address: string | null) => act(async () => lookups[n]!.answer(address));
const open = async (number?: number) => {
  await renderScreen(StopPickerMap, { center: CENTER, number, onConfirm, onClose });
  await finishStyle();
};

beforeEach(() => {
  resetMapbox();
  lookups.length = 0;
  onConfirm.mockReset();
  onClose.mockReset();
  setThemePreference('light');
});
afterEach(async () => {
  await cleanupScreens();
  vi.restoreAllMocks();
  setThemePreference('system');
});

it('wears the colours of the brand in the theme of the page, and no other style', async () => {
  setThemePreference('dark');
  await open();
  expect(theMap().styles).toEqual([mapStyleFor('dark')]);
  expect(theMap().getLayer('land')!.paint!['background-color']).toBe(MAP_THEME.dark.base.land);
});

// TG-33: a ride without a usable pickup opened on La Habana.
it('without the pickup it opens on all of Cuba, and a tap comes closer before it chooses', async () => {
  await renderScreen(StopPickerMap, { center: { latitude: 0, longitude: 0 }, onConfirm, onClose });
  await finishStyle();
  expect(theMap().options.center).toEqual([CUBA_CENTER.longitude, CUBA_CENTER.latitude]);
  expect(theMap().getZoom()).toBeLessThan(MIN_PICK_ZOOM);
  const matanzas = { lat: 23.0467, lng: -81.5783 };
  await onMap('click', { lngLat: matanzas });
  expect(markersOf('map-stop')).toEqual([]);
  expect(theMap().getCenter()).toMatchObject(matanzas);
  await onMap('click', { lngLat: matanzas });
  expect(markersOf('map-stop').map(placeOf)).toEqual([[matanzas.lng, matanzas.lat]]);
});

it('a tap leaves the numbered stop there, and it is confirmed with its address', async () => {
  await open(2);
  expect(isDisabled(confirmButton())).toBe(true);
  await onMap('click', { lngLat: { lat: 23.135, lng: -82.37 } });
  expect(markersOf('map-stop').map((m) => [m.getElement().textContent, placeOf(m)])).toEqual([['2', [-82.37, 23.135]]]);
  expect(screenText()).toContain(web('track.stop_picker_resolving'));
  expect(isDisabled(confirmButton())).toBe(true);
  await answer(0, 'Calle 23 e/ L y M, Vedado');
  await press(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith({ address: 'Calle 23 e/ L y M, Vedado', latitude: 23.135, longitude: -82.37 });
});

it('the address of an older point never replaces the one of the last', async () => {
  await open();
  await onMap('click', { lngLat: { lat: 23.135, lng: -82.37 } });
  await onMap('click', { lngLat: { lat: 23.14, lng: -82.36 } });
  await answer(1, 'Calle Nueva');
  await answer(0, 'Calle Vieja');
  expect(screenText()).toContain('Calle Nueva');
  await press(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith({ address: 'Calle Nueva', latitude: 23.14, longitude: -82.36 });
});

it('with the keyboard, Enter takes the middle of the map', async () => {
  await open();
  const canvas = theMap().getCanvas();
  expect(document.getElementById(canvas.getAttribute('aria-describedby')!)!.textContent).toContain(web('map.pick_with_keys'));
  await act(async () => { canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  expect(markersOf('map-stop').map(placeOf)).toEqual([[-82.38, 23.13]]);
  await answer(0, null);
  // Nobody knows its street: the point itself is confirmed.
  await press(confirmButton());
  expect(onConfirm).toHaveBeenCalledWith({ address: '23.13000, -82.38000', latitude: 23.13, longitude: -82.38 });
});

it('is a dialog: it takes the focus, Escape closes it and the focus goes back', async () => {
  function Page() {
    const [picking, setPicking] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setPicking(true)}>Marcar en el mapa</button>
        {picking && <StopPickerMap center={CENTER} onConfirm={onConfirm} onClose={() => setPicking(false)} />}
      </>
    );
  }
  await renderScreen(Page);
  const opener = getButton('Marcar en el mapa');
  opener.focus();
  await press(opener);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(document.activeElement).toBe(dialog);
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)!.textContent).toBe(web('track.stop_picker_title'));
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(opener);
});
