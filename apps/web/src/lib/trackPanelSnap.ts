// The heights of the ride panel on a phone (TG-131), as a percentage of the
// screen: the rider drags it like the app's sheet instead of scrolling a box
// inside a page that also scrolls.

export type PanelSnap = 'peek' | 'half' | 'full';

export const PANEL_SNAP_PCT: Record<PanelSnap, number> = { peek: 24, half: 55, full: 90 };

const ORDER: PanelSnap[] = ['peek', 'half', 'full'];

/** The free strip (px) the map keeps under the site's header for the Mapbox logo and the "i" (TG-8). */
export const MAP_ORNAMENT_STRIP_PX = 44;

/**
 * The highest the panel may go, as a percentage of the screen: 90, or less where that would
 * cover the ornaments' strip under the header (`headerPx`, --site-top-h). track.css applies
 * the same limit with min().
 */
export function panelMaxPct(screenPx: number, headerPx: number): number {
  if (!(screenPx > 0)) return PANEL_SNAP_PCT.full;
  const room = ((screenPx - Math.max(0, headerPx) - MAP_ORNAMENT_STRIP_PX) / screenPx) * 100;
  return Math.max(PANEL_SNAP_PCT.peek, Math.min(PANEL_SNAP_PCT.full, room));
}

/** The panel height while a finger drags it `dragUpPx` up from `startPct`, up to `maxPct`. */
export function draggedPanelPct(startPct: number, dragUpPx: number, screenPx: number, maxPct: number = PANEL_SNAP_PCT.full): number {
  if (!(screenPx > 0)) return startPct;
  const pct = Math.min(startPct, maxPct) + (dragUpPx / screenPx) * 100;
  return Math.min(maxPct, Math.max(PANEL_SNAP_PCT.peek, pct));
}

export interface PanelStop {
  snap: PanelSnap;
  pct: number;
}

/**
 * The stops the panel can really reach under `maxPct` (panelMaxPct), low to high. A stop
 * capped to the same height as a higher one is dropped: the higher name wins, so the top
 * of a drag and of the taps is always "full" (TG8-05).
 */
export function panelStops(maxPct: number = PANEL_SNAP_PCT.full): PanelStop[] {
  const capped = ORDER.map((snap) => ({ snap, pct: Math.min(PANEL_SNAP_PCT[snap], maxPct) }));
  return capped.filter((s, i) => !capped.slice(i + 1).some((h) => h.pct === s.pct));
}

/** Where the panel rests once released at `pct`: the nearest stop it can reach under `maxPct`. */
export function nearestPanelSnap(pct: number, maxPct: number = PANEL_SNAP_PCT.full): PanelSnap {
  return panelStops(maxPct).reduce((best, s) => (Math.abs(s.pct - pct) < Math.abs(best.pct - pct) ? s : best)).snap;
}

/**
 * A tap on the handle (or Enter on a keyboard): one stop up the list panelStops gives,
 * and from the top back to the one below it. A stop that is not in the list (capped onto
 * a higher one) counts as the stop at its height.
 */
export function nextPanelSnap(snap: PanelSnap, maxPct: number = PANEL_SNAP_PCT.full): PanelSnap {
  const stops = panelStops(maxPct);
  const at = stops.findIndex((s) => s.snap === nearestPanelSnap(Math.min(PANEL_SNAP_PCT[snap], maxPct), maxPct));
  const next = at + 1 < stops.length ? stops[at + 1] : stops[Math.max(0, at - 1)];
  return next!.snap;
}
