import { MAP_ORNAMENT_STRIP, setWebMapOrnamentsInset, type WebMapWithContainer } from '@tricigo/utils/mapOrnaments';

/**
 * TG-8: how far the top-left corner of a map (logo and "i") moves down to stay under the
 * site's sticky header: what the header covers of the map's top, never so far that the
 * corner leaves the map.
 */
export function cornerInsetUnderSiteTop(siteTopBottom: number, mapTop: number, mapHeight: number): number {
  const covered = Math.ceil(siteTopBottom - mapTop);
  if (!(covered > 0)) return 0;
  return Math.min(covered, Math.max(0, Math.floor(mapHeight - MAP_ORNAMENT_STRIP)));
}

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
    setWebMapOrnamentsInset(map, 'top-left', cornerInsetUnderSiteTop(site.getBoundingClientRect().bottom, box.top, box.height));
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
