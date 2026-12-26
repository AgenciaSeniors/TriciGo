// ============================================================
// TG-8: the Mapbox logo and the credits are in the part of the map that shows.
//
// Seen in Chromium on a 360 x 800 phone: the map of the booking is a box longer
// than what the window leaves, and the button pinned to its bottom covered both
// until the rider scrolled; and with the panel of a ride all the way up, the "i"
// was on top of a zoom button.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));

import BookingMap from '@/app/book/BookingMap';
import TrackingMap from '@/app/track/TrackingMap';
import { coverEdge } from '@/lib/coveredEdges';
import { finishStyle, resetMapbox, theMap } from './support/fakeMapbox';
import { stubVehicleImages } from './support/vehicleImages';

const noop = () => undefined;
const mapCss = readFileSync(join(__dirname, '../../lib/map/map.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Where the map and what covers it from below are in the window. */
let boxes: Record<'map' | 'button', [top: number, height: number]>;
let frames: FrameRequestCallback[];
const nextFrame = () => act(async () => { for (const frame of frames.splice(0)) frame(0); });
const canvas = () => theMap().getContainer();
const pastView = () => canvas().style.getPropertyValue('--map-past-view');

beforeEach(() => {
  resetMapbox();
  stubVehicleImages();
  frames = [];
  boxes = { map: [484, 420], button: [704, 96] };
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [top, height] = this.matches('.the-button') ? boxes.button : this.matches('.header-glass') ? [0, 69] : boxes.map;
    return new DOMRect(0, top, 360, height);
  });
});
afterEach(async () => {
  await cleanupScreens();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const Booking = () => (
  <BookingMap
    pickup={null} dropoff={null} userLocation={null} onSetPickup={noop} onSetDropoff={noop} onRequestLocation={noop} onConfirmLocation={noop}
    locationLoading={false} locationError={null} selectionStep="pickup" pickupAddress={null} dropoffAddress={null}
    centerAddress={null} centerAddressLoading={false} flyToTarget={null} routeCoords={null} routeLoading={false}
  />
);

describe('the map of the booking on a phone, longer than what shows of it', () => {
  it('keeps both over the button of the page while it scrolls', async () => {
    const button = document.body.appendChild(document.createElement('div'));
    button.className = 'the-button';
    const uncover = coverEdge('bottom', button);
    await renderScreen(Booking);
    await finishStyle();
    // The map ends 104 points under the window, whose last 96 are the button.
    expect(pastView()).toBe('200px');

    // Scrolled: all of it shows.
    boxes.map = [100, 420];
    window.dispatchEvent(new Event('scroll'));
    await nextFrame();
    expect(pastView()).toBe('0px');

    // Back, almost gone under the edge: they do not leave the map by its top.
    boxes.map = [790, 420];
    window.dispatchEvent(new Event('scroll'));
    await nextFrame();
    expect(pastView()).toBe(`${420 - 34}px`);

    boxes.map = [484, 420];
    await act(async () => uncover());
    await nextFrame();
    expect(pastView()).toBe('104px');
  });

  it('the page moves the corners, not only the variable', () => {
    expect(/\.map-frame \.mapboxgl-ctrl-bottom-left,\s*\.map-frame \.mapboxgl-ctrl-bottom-right \{([^}]*)\}/.exec(mapCss)![1])
      .toContain('bottom: max(var(--map-covered-bottom, 0px), var(--map-past-view, 0px));');
  });
});

describe('the zoom buttons and the "i", on the same side', () => {
  const BUTTONS = 98;
  const CREDITS = 44;
  it.each([
    // Between the header and the panel of a ride: at rest, on a short phone with the SOS, and with the panel all the way up.
    [232, { byLogo: false, buttons: true }],
    [128, { byLogo: true, buttons: true }],
    [44, { byLogo: true, buttons: false }],
  ])('in a strip of %d', async (room, { byLogo, buttons }) => {
    const heard: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { heard.push(cb); } observe() {} disconnect() {} });
    boxes.map = [0, 800];
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.matches('.mapboxgl-ctrl-top-right') ? BUTTONS : this.matches('.mapboxgl-ctrl-bottom-right') ? CREDITS : 0;
    });
    // What covers the map is measured in trackMapOrnaments; here, a header of 69 and a panel under `room` points of map.
    boxes.button = [69 + room, 800 - 69 - room];
    await renderScreen(() => (
      <div>
        <header className="header-glass" />
        <div className="track-map-hero"><TrackingMap pickupLat={23.13} pickupLng={-82.38} dropoffLat={23.13} dropoffLng={-82.36} /></div>
        <div className="track-panel the-button" />
      </div>
    ));
    await finishStyle();
    await act(async () => { for (const cb of heard) cb(); });
    expect({ byLogo: canvas().hasAttribute('data-credits-by-logo'), buttons: !canvas().hasAttribute('data-no-buttons') }).toEqual({ byLogo, buttons });
  });

  it('the page moves them', () => {
    expect(mapCss).toMatch(/\.map-canvas\[data-no-buttons\] \.mapboxgl-ctrl-top-right \{\s*visibility: hidden;/);
    expect(mapCss).toMatch(/\.map-canvas\[data-credits-by-logo\] \.mapboxgl-ctrl-bottom-right \{\s*right: auto;\s*left: 100px;/);
  });
});
