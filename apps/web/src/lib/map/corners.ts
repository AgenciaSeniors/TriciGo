// ============================================================
// The two bottom corners of a map: the Mapbox logo and the "i" with the credits
// (TG-8). Mapbox's terms want both in view.
//
// A map that is a box in a long page (the booking on a phone) goes under the edge
// of the window, and under what the page pins there: its button, the cookie
// notice. The corners stay over it while the page moves (map.css).
// ============================================================

import { coveredHeight, onCoveredChange } from '@/lib/coveredEdges';

/** A corner's control and the margin Mapbox leaves under it. */
const CORNER_PX = 34;

/** Mapbox leaves this over each group of buttons. */
const GROUP_MARGIN_PX = 10;

/** Past the window on the sides where the map is not watched. */
const FAR_PX = 100_000;

/**
 * The buttons are over the "i": the zoom, and "Centrar" once the rider moves the map. In a short strip, in
 * this order: "Centrar" goes beside the zoom, the "i" beside the logo, and what still does not fit is hidden,
 * the zoom first. Worked out from the sizes: where the corners are may still be moving.
 */
export function fitCorners(map: HTMLElement): void {
  const px = (el: HTMLElement | null, name: string) => parseFloat(el?.style.getPropertyValue(name) ?? '') || 0;
  const high = (selector: string) => map.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
  const group = (selector: string) => { const height = high(selector); return height && height + GROUP_MARGIN_PX; };
  const frame = map.parentElement;
  const room = map.clientHeight - px(frame, '--map-covered-top') - Math.max(px(frame, '--map-covered-bottom'), px(map, '--map-past-view'));
  const zoom = group('.mapboxgl-ctrl-top-right .mapboxgl-ctrl-group:not(.map-recenter)');
  const recenter = group('.map-recenter');
  const beside = recenter > 0 && room < zoom + recenter;
  map.toggleAttribute('data-recenter-beside', beside);
  map.toggleAttribute('data-credits-by-logo', room < (beside ? zoom : zoom + recenter) + high('.mapboxgl-ctrl-bottom-right'));
  map.toggleAttribute('data-no-zoom', room < zoom);
  map.toggleAttribute('data-no-recenter', room < recenter);
}

/**
 * Calls back once the map is not at `top` any more, with no scroll and no size of its own that says it:
 * what the page has over it came or went, as the invitation to share a ride. The browser is asked how much
 * of the map is under a line inside its first two pixels: any move changes it. Good for one place.
 */
function onLeaving(map: HTMLElement, { top, height }: DOMRect, moved: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined' || height < CORNER_PX) return () => undefined;
  const line = Math.floor(top) + 2;
  const under = height - (line - top);
  const place = new IntersectionObserver((seen) => {
    // The first call comes always, and says where the map is by then.
    if (Math.abs(seen[seen.length - 1]!.boundingClientRect.top - top) >= 0.5) moved();
  }, {
    rootMargin: `${-line}px ${FAR_PX}px ${FAR_PX}px`,
    threshold: [(under - 0.5) / height, (under + 0.5) / height],
  });
  place.observe(map);
  return () => place.disconnect();
}

/** Keeps the corners in the part of the map that shows. Returns how to stop. */
export function followView(map: HTMLElement): () => void {
  let frame = 0;
  let stopPlace = () => {};
  const place = () => {
    frame = 0;
    const box = map.getBoundingClientRect();
    const past = box.bottom - (window.innerHeight - coveredHeight('bottom'));
    map.style.setProperty('--map-past-view', `${Math.round(Math.max(0, Math.min(past, box.height - CORNER_PX)))}px`);
    fitCorners(map);
    stopPlace();
    stopPlace = onLeaving(map, box, later);
  };
  const later = () => { frame ||= requestAnimationFrame(place); };
  place();
  // Capture: a map can also be in a box that scrolls.
  const scroll = { capture: true, passive: true };
  window.addEventListener('scroll', later, scroll);
  window.addEventListener('resize', later);
  const stopCovers = onCoveredChange(later);
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
  sizes?.observe(map);
  return () => {
    cancelAnimationFrame(frame);
    stopPlace();
    window.removeEventListener('scroll', later, scroll);
    window.removeEventListener('resize', later);
    stopCovers();
    sizes?.disconnect();
  };
}
