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
