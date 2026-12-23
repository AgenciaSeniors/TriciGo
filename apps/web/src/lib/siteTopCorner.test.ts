// TG-8 sweep: a web map in the page's flow (/book's sticky map, the saved places map)
// goes under the sticky header (SiteTop) as the page scrolls, or when the offline notice
// makes the header taller. Its top-left corner (logo and "i") follows the header's bottom.
import { afterEach, describe, expect, it } from 'vitest';
import { cornerInsetUnderSiteTop, keepCornerUnderSiteTop } from './siteTopCorner';

afterEach(() => { document.body.innerHTML = ''; });

describe('cornerInsetUnderSiteTop', () => {
  it.each([
    // header bottom, map top, map height → px the corner moves down
    [69, 80, 510, 0], [104, 80, 510, 24], [69, -100, 510, 169], [104, 21, 731, 83], [69, -600, 510, 466],
  ])('header to %d, map at %d (%d tall): %d px', (header, top, h, px) => {
    expect(cornerInsetUnderSiteTop(header, top, h)).toBe(px);
  });
});

describe('keepCornerUnderSiteTop', () => {
  it('moves the corner as the page scrolls and stops when told', async () => {
    document.body.innerHTML = '<div data-site-top></div><div id="map"><div class="mapboxgl-ctrl-top-left"></div></div>';
    const site = document.querySelector('[data-site-top]') as HTMLElement;
    const container = document.getElementById('map') as HTMLElement;
    let mapTop = 80;
    site.getBoundingClientRect = () => ({ bottom: 104, top: 0 } as DOMRect);
    container.getBoundingClientRect = () => ({ top: mapTop, height: 510, bottom: mapTop + 510 } as DOMRect);
    const corner = container.querySelector('.mapboxgl-ctrl-top-left') as HTMLElement;
    const stop = keepCornerUnderSiteTop({ getContainer: () => container });
    expect(corner.style.top).toBe('24px');
    mapTop = -50;
    window.dispatchEvent(new Event('scroll'));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(corner.style.top).toBe('154px');
    stop();
    mapTop = 200;
    window.dispatchEvent(new Event('scroll'));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(corner.style.top).toBe('154px');
  });
});

// TG8-C3-10 (cross-review tg8-map-attribution-c3): with an 68 px header and the 420 px map at
// -267, the corner went down 335 px, onto /book's confirm bar (z-index 15, at most from 350).
describe('the corner and /book’s confirm bar', () => {
  it('stops right above the bar', () => {
    const barH = 70;
    const px = cornerInsetUnderSiteTop(68, -267, 420, barH);
    // mapbox-gl's own 10 px margin and the 24 px "i" under the inset.
    expect(px + 10 + 24).toBeLessThanOrEqual(420 - barH);
    // Without a bar, as before.
    expect(cornerInsetUnderSiteTop(68, -267, 420)).toBe(335);
  });

  it('reads the bar the page marks next to the map', async () => {
    document.body.innerHTML = '<div data-site-top></div><div><div id="map"><div class="mapboxgl-ctrl-top-left"></div></div><div data-map-bottom-cover></div></div>';
    const site = document.querySelector('[data-site-top]') as HTMLElement;
    const container = document.getElementById('map') as HTMLElement;
    const bar = document.querySelector('[data-map-bottom-cover]') as HTMLElement;
    site.getBoundingClientRect = () => ({ bottom: 68, top: 0 } as DOMRect);
    container.getBoundingClientRect = () => ({ top: -267, height: 420, bottom: 153 } as DOMRect);
    bar.getBoundingClientRect = () => ({ height: 70 } as DOMRect);
    const stop = keepCornerUnderSiteTop({ getContainer: () => container });
    const corner = container.querySelector('.mapboxgl-ctrl-top-left') as HTMLElement;
    expect(Number.parseFloat(corner.style.top) + 10 + 24).toBeLessThanOrEqual(420 - 70);
    stop();
  });
});
