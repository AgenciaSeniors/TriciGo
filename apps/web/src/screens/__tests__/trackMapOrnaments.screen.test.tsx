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
    expect(panel).toMatch(/height:\s*min\(\s*calc\(var\(--track-panel-pct,\s*55\)\s*\*\s*1vh\),\s*calc\(100vh\s*-\s*var\(--site-top-h,\s*64px\)\s*-\s*44px\)\s*\)/);
    expect(media).toMatch(/height:\s*min\(\s*calc\(var\(--track-panel-pct,\s*55\)\s*\*\s*1dvh\),\s*calc\(100dvh\s*-\s*var\(--site-top-h,\s*64px\)\s*-\s*44px\)\s*\)/);
  });

  // TG8-06: on a desktop the sticky map starts under the sticky header, scrolled or not.
  it('the desktop map sticks under the header and is that much shorter', () => {
    const desktop = css.slice(0, css.indexOf('@media (max-width: 768px)'));
    const hero = /\.track-map-hero\s*\{([^}]*)\}/.exec(desktop)?.[1] ?? '';
    expect(hero).toMatch(/position:\s*sticky/);
    expect(hero).toMatch(/top:\s*var\(--site-top-h,\s*64px\)/);
    expect(hero).toMatch(/height:\s*calc\(100vh\s*-\s*var\(--site-top-h,\s*64px\)\)/);
  });
});
