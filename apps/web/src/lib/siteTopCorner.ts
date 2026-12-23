import { MAP_ORNAMENT_STRIP, setWebMapOrnamentsInset, type WebMapWithContainer } from '@tricigo/utils/mapOrnaments';

/**
 * TG-8: how far the top-left corner of a map (logo and "i") moves down to stay under the
 * site's sticky header: what the header covers of the map's top, never so far that the
 * corner leaves the map, nor into what the page draws over the map's bottom (`bottomCover`,
 * /book's confirm bar, TG8-C3-10). When the part of the map left between them is shorter
 * than the strip, the bar keeps its place and the corner stops right above it.
 */
export function cornerInsetUnderSiteTop(siteTopBottom: number, mapTop: number, mapHeight: number, bottomCover = 0): number {
  const covered = Math.ceil(siteTopBottom - mapTop);
  if (!(covered > 0)) return 0;
  const cover = Number.isFinite(bottomCover) && bottomCover > 0 ? bottomCover : 0;
  return Math.min(covered, Math.max(0, Math.floor(mapHeight - cover - MAP_ORNAMENT_STRIP)));
}

/** What a page draws over its map's bottom edge marks itself with this attribute (a sibling of the map). */
export const MAP_BOTTOM_COVER_ATTR = 'data-map-bottom-cover';

/**
 * Keep a page map's top-left corner under the sticky header (SiteTop, with the offline notice)
 * while the page scrolls and the window or the header changes size. Returns the stop.
 * Not for the tracking pages: track.css places their corner.
 */
export function keepCornerUnderSiteTop(map: WebMapWithContainer): () => void {
  let frame = 0;
  const update = () => {
    frame = 0;
    const container = map.getContainer?.();
    const site = document.querySelector('[data-site-top]');
    if (!container || !site) return;
    const box = container.getBoundingClientRect();
    const bar = container.parentElement?.querySelector(`[${MAP_BOTTOM_COVER_ATTR}]`);
    const barH = bar ? bar.getBoundingClientRect().height : 0;
    setWebMapOrnamentsInset(map, 'top-left', cornerInsetUnderSiteTop(site.getBoundingClientRect().bottom, box.top, box.height, barH));
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  update();
  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule);
  const site = document.querySelector('[data-site-top]');
  const observer = typeof ResizeObserver !== 'undefined' && site ? new ResizeObserver(schedule) : null;
  if (observer && site) observer.observe(site);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener('scroll', schedule, { capture: true });
    window.removeEventListener('resize', schedule);
    observer?.disconnect();
  };
}
