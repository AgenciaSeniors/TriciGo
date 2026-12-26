// ============================================================
// TG-8: on a phone the map of a ride is the whole screen, under the site's header and
// the panel the person drags. The Mapbox logo and the credits stand on the panel
// (lib/map/map.css), so the panel stops where they still fit under the header.
//
// This opens the map with the panel over it, gives each one the box track.css draws,
// and checks that the two corners are on the map, between the header and the panel.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';

vi.mock('mapbox-gl', async () => (await import('./support/fakeMapbox')).mapboxModule);
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: () => new Promise(() => undefined),
  fetchMultiStopRoute: () => new Promise(() => undefined),
}));

import TrackingMap from '@/app/track/TrackingMap';
import { TrackPanel } from '@/app/track/TrackPanel';
import { coverEdge } from '@/lib/coveredEdges';
import { finishStyle, resetMapbox, theMap } from './support/fakeMapbox';
import { stubVehicleImages } from './support/vehicleImages';
import { cssPanelPx } from './support/trackPanelCss';

const mapCss = readFileSync(join(__dirname, '../../lib/map/map.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** Mapbox's own margin under a control of a bottom corner, and the taller of the two: the "i". */
const MARGIN = 10;
const CONTROL = 24;

let screen = 0;
let header = 0;
const panelPx = () => {
  const panel = document.querySelector<HTMLElement>('.track-panel')!;
  return cssPanelPx(Number(panel.style.getPropertyValue('--track-panel-pct')), screen, header);
};

beforeEach(() => {
  resetMapbox();
  stubVehicleImages();
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => screen);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const box = (top: number, height: number) => new DOMRect(0, top, 360, height);
    if (this.matches('.header-glass')) return box(0, header);
    if (this.matches('.track-panel')) return box(screen - panelPx(), panelPx());
    return box(0, screen);
  });
});
afterEach(async () => {
  await cleanupScreens();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const Page = () => (
  <div className="track-layout">
    <div className="track-map-hero">
      <TrackingMap pickupLat={23.13} pickupLng={-82.38} dropoffLat={23.13} dropoffLng={-82.36} />
    </div>
    <TrackPanel><p>ride</p></TrackPanel>
  </div>
);

describe('the logo and the credits of the map of a ride, on a phone', () => {
  it('stand on what covers the bottom of the map', () => {
    const corner = /\.map-frame \.mapboxgl-ctrl-bottom-left,\s*\.map-frame \.mapboxgl-ctrl-bottom-right \{([^}]*)\}/.exec(mapCss)![1]!;
    expect(corner).toContain('bottom: max(var(--map-covered-bottom, 0px), var(--map-past-view, 0px));');
  });

  it.each([
    [568, 69], [640, 69], [780, 69], [844, 69], [915, 69],
    // With the notice of a lost connection, or with large text.
    [640, 109], [844, 140],
  ])('on a screen of %d with a header of %d, they are in view wherever the panel rests', async (high, top) => {
    screen = high;
    header = top;
    vi.stubGlobal('innerHeight', high);
    const bar = document.body.appendChild(document.createElement('header'));
    bar.className = 'header-glass';
    const uncover = coverEdge('top', bar);
    // The panel tells the map its new size, as the browser does.
    const resized: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized.push(cb); } observe() {} disconnect() {} });
    try {
      await renderScreen(Page);
      await finishStyle();
      expect(theMap().getContainer().querySelectorAll('.mapboxgl-ctrl-attrib')).toHaveLength(1);
      const handle = document.querySelector<HTMLButtonElement>('.track-panel-handle')!;
      const rests = new Set<string>();
      for (let tap = 0; tap < 4; tap += 1) {
        await act(async () => { for (const cb of resized) cb(); });
        rests.add(document.querySelector('.track-panel')!.getAttribute('data-snap')!);
        const covered = Number.parseFloat(document.querySelector<HTMLElement>('.map-frame')!.style.getPropertyValue('--map-covered-bottom'));
        const highest = high - covered - MARGIN - CONTROL;
        expect(highest, `under the header, at ${[...rests].at(-1)}`).toBeGreaterThanOrEqual(top);
        expect(high - covered - MARGIN, 'over the panel').toBeLessThanOrEqual(high - panelPx());
        await act(async () => { handle.click(); });
      }
      expect(rests).toContain('full');
    } finally {
      uncover();
      bar.remove();
    }
  });
});
