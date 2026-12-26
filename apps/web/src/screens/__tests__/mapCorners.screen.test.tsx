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

/** The browser's, for a window as wide as the map: when it looks, it calls if the share of the map in its area crossed one of the thresholds. */
class Intersections {
  static watching = new Set<Intersections>();
  static look = () => act(async () => { for (const one of [...Intersections.watching]) one.look(); });
  private map!: Element;
  private crossed = -1;
  constructor(private call: (entries: { boundingClientRect: DOMRect }[]) => void, private at: { rootMargin: string; threshold: number[] }) {}
  observe(map: Element) { this.map = map; Intersections.watching.add(this); }
  disconnect() { Intersections.watching.delete(this); }
  private look() {
    const [over = 0, , under = 0] = this.at.rootMargin.split(' ').map(parseFloat);
    const box = this.map.getBoundingClientRect();
    const share = (Math.min(box.bottom, innerHeight + under) - Math.max(box.top, -over)) / box.height;
    const crossed = this.at.threshold.filter((threshold) => share >= threshold).length;
    if (crossed === this.crossed) return;
    this.crossed = crossed;
    this.call([{ boundingClientRect: box }]);
  }
}
const pastView = () => canvas().style.getPropertyValue('--map-past-view');

beforeEach(() => {
  resetMapbox();
  stubVehicleImages();
  frames = [];
  boxes = { map: [484, 420], button: [704, 96] };
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  Intersections.watching.clear();
  vi.stubGlobal('IntersectionObserver', Intersections);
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

  // Codex, TG8-R1-01: the invitation to share a ride comes over the map, and nothing scrolls nor changes size.
  it('follows the map when what is over it in the page comes or goes', async () => {
    const button = document.body.appendChild(document.createElement('div'));
    button.className = 'the-button';
    coverEdge('bottom', button);
    boxes.map = [484, 320];
    await renderScreen(Booking);
    await finishStyle();
    await Intersections.look();
    expect(frames).toHaveLength(0);
    expect(pastView()).toBe('100px');

    for (const [top, past] of [[564, 180], [484, 100], [485.5, 102], [300, 0], [564.25, 180]] as const) {
      boxes.map = [top, 320];
      await Intersections.look();
      await nextFrame();
      expect(pastView()).toBe(`${past}px`);
      // In its place, it is not measured again in each frame.
      await Intersections.look();
      expect(frames).toHaveLength(0);
    }
    // One at a time, and none once the page is gone.
    expect(Intersections.watching.size).toBe(1);
    await cleanupScreens();
    expect(Intersections.watching.size).toBe(0);
  });

  it('the page moves the corners, not only the variable', () => {
    expect(/\.map-frame \.mapboxgl-ctrl-bottom-left,\s*\.map-frame \.mapboxgl-ctrl-bottom-right \{([^}]*)\}/.exec(mapCss)![1])
      .toContain('bottom: max(var(--map-covered-bottom, 0px), var(--map-past-view, 0px));');
  });
});

describe('the buttons and the "i", on the same side', () => {
  const HIGH = { '.map-recenter': 44, '.mapboxgl-ctrl-group': 88, '.mapboxgl-ctrl-bottom-right': 44 };
  const ON = { beside: 'data-recenter-beside', byLogo: 'data-credits-by-logo', noZoom: 'data-no-zoom', noRecenter: 'data-no-recenter' };
  const on = () => Object.entries(ON).filter(([, attribute]) => canvas().hasAttribute(attribute)).map(([name]) => name);

  it.each([
    // Between the header and the panel of a ride, at rest: all of them, one under the other.
    [232, [], []],
    [160, [], ['byLogo']],
    // A short phone with the SOS. "Centrar" was hidden here, and the zoom with it, as soon as the rider moved the map.
    [128, ['byLogo'], ['beside', 'byLogo']],
    [121, ['byLogo'], ['beside', 'byLogo']],
    // Another notice over the panel: room for one button.
    [60, ['byLogo', 'noZoom'], ['beside', 'byLogo', 'noZoom']],
    // The panel all the way up.
    [44, ['byLogo', 'noZoom'], ['beside', 'byLogo', 'noZoom', 'noRecenter']],
  ])('in a strip of %d', async (room, following, movedByHand) => {
    const heard: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { heard.push(cb); } observe() {} disconnect() {} });
    boxes.map = [0, 800];
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hidden ? 0 : Object.entries(HIGH).find(([selector]) => this.matches(selector))?.[1] ?? 0;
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
    expect(on()).toEqual(following);
    // "Centrar" comes with the gesture: nothing changed size, so nothing else would make room for it.
    await act(async () => { theMap().moveByHand({ zoom: 16 }); });
    expect(on()).toEqual(movedByHand);
  });

  it('the page moves them', () => {
    expect(mapCss).toMatch(/\.map-canvas\[data-recenter-beside\] \.map-recenter \{\s*position: absolute;\s*top: 0;\s*right: 54px;/);
    expect(mapCss).toMatch(/\.map-canvas\[data-no-zoom\] \.mapboxgl-ctrl-top-right > :not\(\.map-recenter\),\s*\.map-canvas\[data-no-recenter\] \.map-recenter \{\s*visibility: hidden;/);
    expect(mapCss).toMatch(/\.map-canvas\[data-credits-by-logo\] \.mapboxgl-ctrl-bottom-right \{\s*right: auto;\s*left: 100px;/);
  });
});
