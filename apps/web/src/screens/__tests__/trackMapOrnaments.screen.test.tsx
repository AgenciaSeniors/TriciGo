// ============================================================
// TG-8 delivery 2, TG8-01: on a phone the tracking map is fixed under the site's
// sticky header (z-index 50). The Mapbox logo and the "i" (top-left, createWebMap)
// were under it. SiteTop publishes the header's real height, the offline warning
// included, and track.css puts the map's top corners just below it.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { SITE_TOP_VAR, SiteTop } from '@/components/SiteTop';

type Observed = { cb: () => void; el: Element };
const observers: Observed[] = [];
class FakeResizeObserver {
  constructor(private cb: () => void) {}
  observe(el: Element) { observers.push({ cb: this.cb, el }); }
  disconnect() { /* nothing */ }
}

function setHeight(el: Element, h: number) {
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: h });
}

afterEach(() => {
  observers.length = 0;
  document.documentElement.style.removeProperty(SITE_TOP_VAR);
});

describe('SiteTop publishes the height of the header and the offline warning', () => {
  it('follows the warning as it shows and goes', async () => {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver;
    await renderScreen(() => <SiteTop><header>TriciGo</header></SiteTop>);
    const top = document.querySelector('[data-site-top]')!;
    // 390×844 phone: a 52 px header.
    setHeight(top, 52);
    await act(async () => { for (const o of observers) o.cb(); });
    expect(document.documentElement.style.getPropertyValue(SITE_TOP_VAR)).toBe('52px');
    // The connection warning above it: 36 px more.
    setHeight(top, 88);
    await act(async () => { for (const o of observers) o.cb(); });
    expect(document.documentElement.style.getPropertyValue(SITE_TOP_VAR)).toBe('88px');
  });
});

describe('track.css puts the map controls under the header on a phone', () => {
  const css = readFileSync(join(__dirname, '../../app/track/[id]/track.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const media = /@media\s*\(max-width:\s*768px\)\s*\{([\s\S]*)$/.exec(css)?.[1] ?? '';

  it.each(['top-left', 'top-right'])('the %s corner of the fixed map starts at --site-top-h', (corner) => {
    const rule = new RegExp(`\\.track-map-hero\\s+\\.mapboxgl-ctrl-${corner}[^{]*\\{([^}]*)\\}`).exec(media)
      ?? new RegExp(`\\.track-map-hero\\s+\\.mapboxgl-ctrl-${corner}\\s*,[^{]*\\{([^}]*)\\}`).exec(media);
    expect(rule?.[1]).toMatch(/top:\s*var\(--site-top-h,\s*\d+px\)/);
  });

  // TG8-05: at its highest the panel stops 44 px under the header (TG-8's strip).
  it('the phone panel is never taller than the screen under the header and the strip', () => {
    const panel = /\.track-panel\s*\{([^}]*)\}/.exec(media)?.[1] ?? '';
    // TG8-C4-05: inside max(76px, …), the handle and one row (trackPanelRoom.screen.test.tsx).
    expect(panel).toMatch(/height:\s*max\(76px,\s*min\(\s*calc\(var\(--track-panel-pct,\s*55\)\s*\*\s*1vh\),\s*calc\(100vh\s*-\s*var\(--site-top-h,\s*64px\)\s*-\s*44px\)\s*\)\)/);
    expect(media).toMatch(/height:\s*max\(76px,\s*min\(\s*calc\(var\(--track-panel-pct,\s*55\)\s*\*\s*1dvh\),\s*calc\(100dvh\s*-\s*var\(--site-top-h,\s*64px\)\s*-\s*44px\)\s*\)\)/);
  });

  // TG8-06: on a desktop the sticky map starts under the sticky header, scrolled or not.
  it('the desktop map sticks under the header and is that much shorter', () => {
    const desktop = css.slice(0, css.indexOf('@media (max-width: 768px)'));
    const hero = /\.track-map-hero\s*\{([^}]*)\}/.exec(desktop)?.[1] ?? '';
    expect(hero).toMatch(/position:\s*sticky/);
    expect(hero).toMatch(/top:\s*var\(--site-top-h,\s*64px\)/);
    expect(hero).toMatch(/height:\s*calc\(100vh\s*-\s*var\(--site-top-h,\s*64px\)\)/);
  });

  // TG8-06 round 2: the footer pushes the sticky map up and its top goes under the header.
  // On a desktop the logo and the "i" go to the map's bottom-left corner, which is the grid's
  // bottom (above the footer) or the window's: the header never reaches it.
  it('on a desktop the logo corner is the map’s bottom edge, clear of the header and the ETA badge', () => {
    const desktop = css.slice(0, css.indexOf('@media (max-width: 768px)'));
    const corner = /\.track-map-hero\s+\.mapboxgl-ctrl-top-left\s*\{([^}]*)\}/.exec(desktop)?.[1] ?? '';
    expect(corner).toMatch(/top:\s*auto/);
    expect(corner).toMatch(/bottom:\s*0/);
    const margin = /\.track-map-hero\s+\.mapboxgl-ctrl-top-left\s+\.mapboxgl-ctrl\s*\{([^}]*)\}/.exec(desktop)?.[1] ?? '';
    expect(margin).toMatch(/margin:\s*0 0 10px 10px/);
    const badge = /\.track-eta-badge\s*\{([^}]*)\}/.exec(desktop)?.[1] ?? '';
    expect(badge).toMatch(/bottom:\s*calc\(var\(--space-lg\)\s*\+\s*44px\)/);
    // The phone keeps the corner under the header.
    const phoneCorner = /\.track-map-hero\s+\.mapboxgl-ctrl-top-left,[^{]*\{([^}]*)\}/.exec(media)?.[1] ?? '';
    expect(phoneCorner).toMatch(/bottom:\s*auto/);
  });

  // The sticky geometry track.css gives: a map of 100vh minus the header, sticking under it,
  // inside a grid of at least 100vh after the header, with the footer after the grid.
  const ROW = 28; // MAP_ORNAMENT_HEIGHT: the logo and the "i" in one row
  // Which edge the desktop corner sits on, as track.css says it.
  const desktopCss = css.slice(0, css.indexOf('@media (max-width: 768px)'));
  const onBottom = /bottom:\s*0/.test(/\.track-map-hero\s+\.mapboxgl-ctrl-top-left\s*\{([^}]*)\}/.exec(desktopCss)?.[1] ?? '');
  function logoBand(view: number, header: number, grid: number, scroll: number) {
    const heroH = view - header;
    const docTop = Math.min(Math.max(scroll + header, header), header + grid - heroH);
    const top = docTop - scroll;
    const bottom = top + heroH;
    const logo = onBottom ? [bottom - 10 - ROW, bottom - 10] as const : [top + 10, top + 10 + ROW] as const;
    return { heroTop: top, heroBottom: bottom, logo };
  }
  it.each([
    // window, header (104 = with the offline notice), grid (100vh or a long panel), scroll
    [800, 69, 800, 0], [800, 69, 800, 69], [800, 69, 800, 117], [800, 69, 800, 300],
    [800, 104, 800, 0], [800, 104, 800, 104], [800, 104, 800, 152], [800, 104, 1400, 900],
    [600, 69, 600, 69 + 48], [1080, 69, 1080, 200],
  ])('window %d, header %d, grid %d, scroll %d: the logo is under the header and in the window', (view, header, grid, scroll) => {
    const b = logoBand(view, header, grid, scroll);
    // While the map shows more than the strip under the header, the logo is in it.
    if (b.heroBottom - header < 44) return;
    expect(b.logo[0]).toBeGreaterThanOrEqual(header);
    expect(b.logo[1]).toBeLessThanOrEqual(view);
    // Before any scroll the map ends where the window ends.
    if (scroll === 0) expect(b.heroBottom).toBe(view);
  });
});

// TG8-C3-08 (cross-review tg8-map-attribution-c3): on a desktop the corner went to the map's
// bottom edge but the searching count and the trip progress stayed 16 px over it. Every
// floating panel on the map's bottom edge now stands on the strip; the phone keeps its rule.
describe('track: the floating panels leave the desktop corner free', () => {
  const css = readFileSync(join(__dirname, '../../app/track/[id]/track.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const page = readFileSync(join(__dirname, '../../app/track/[id]/page.tsx'), 'utf8');
  const desktop = css.slice(0, css.indexOf('@media (max-width: 768px)'));
  const media = /@media\s*\(max-width:\s*768px\)\s*\{([\s\S]*)$/.exec(css)?.[1] ?? '';
  const px = (v: string) => Number(/(\d+)px\s*\+\s*(\d+)px/.exec(v)?.slice(1).reduce((a, b) => a + Number(b), 0) ?? /(\d+)px/.exec(v)?.[1]);

  it('every panel on the map’s bottom edge reads the overlay bottom', () => {
    // The searching count and the trip progress: no fixed bottom of their own.
    const bottoms = [...page.matchAll(/position: 'absolute', bottom: ([^,]+),/g)].map((m) => m[1]);
    expect(bottoms.length).toBeGreaterThanOrEqual(2);
    for (const b of bottoms) expect(b).toContain('var(--track-map-overlay-bottom');
  });

  it.each(['searching', 'in_progress'])('desktop (%s): the panel’s rectangle is over the logo’s', () => {
    const rule = /\.track-layout\s*\{([^}]*)\}/.exec(desktop)?.[1] ?? '';
    const value = /--track-map-overlay-bottom:\s*([^;]+);/.exec(rule)?.[1] ?? '16px';
    const overlayBottom = px(value);
    // mapbox-gl's corner: bottom 0, a 10 px margin, the 24 px "i" (the logo is 21): 10 to 34 px.
    const logo = { bottom: 10, top: 10 + 24 };
    expect(overlayBottom).toBeGreaterThanOrEqual(logo.top + 8);
    // Before and after scrolling the map's bottom is the grid's or the window's; the edge
    // the panels and the corner measure from is the same one, so the gap stays.
  });

  it('the phone keeps the panels above the sheet', () => {
    expect(/--track-map-overlay-bottom:\s*calc\(55vh \+ 16px\)/.test(media)).toBe(true);
  });
});
