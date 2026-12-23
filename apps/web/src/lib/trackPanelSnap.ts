// The heights of the ride panel on a phone (TG-131), as a percentage of the
// screen: the rider drags it like the app's sheet instead of scrolling a box
// inside a page that also scrolls.

export type PanelSnap = 'peek' | 'half' | 'full';

export const PANEL_SNAP_PCT: Record<PanelSnap, number> = { peek: 24, half: 55, full: 90 };

const ORDER: PanelSnap[] = ['peek', 'half', 'full'];

/** The free strip (px) the map keeps under the site's header for the Mapbox logo and the "i" (TG-8). */
export const MAP_ORNAMENT_STRIP_PX = 44;

/** The panel's handle and one usable row of its content (px): track.css draws the same. */
export const PANEL_HANDLE_PX = 32;
export const PANEL_ROW_PX = 44;
const PANEL_FLOOR_PX = PANEL_HANDLE_PX + PANEL_ROW_PX;

/**
 * The lowest the panel may go, as a percentage of the screen: peek, or more where peek
 * would leave less than the handle and one row (TG8-C4-05). track.css: max(76px, …).
 */
export function panelMinPct(screenPx: number): number {
  if (!(screenPx > 0)) return PANEL_SNAP_PCT.peek;
  return Math.min(100, Math.max(PANEL_SNAP_PCT.peek, (PANEL_FLOOR_PX / screenPx) * 100));
}

/**
 * The highest the panel may go, as a percentage of the screen: 90, or less where that would
 * cover the ornaments' strip under the header (`headerPx`, --site-top-h). The content comes
 * first: where the handle and one row do not fit with the strip, the strip gives way
 * (TG8-C4-05). track.css applies the same rule with max(76px, min(…)).
 */
export function panelMaxPct(screenPx: number, headerPx: number): number {
  if (!(screenPx > 0)) return PANEL_SNAP_PCT.full;
  const room = ((screenPx - Math.max(0, headerPx) - MAP_ORNAMENT_STRIP_PX) / screenPx) * 100;
  return Math.max(panelMinPct(screenPx), Math.min(PANEL_SNAP_PCT.full, room));
}

/** The panel height while a finger drags it `dragUpPx` up from `startPct`, between `minPct` and `maxPct`. */
export function draggedPanelPct(
  startPct: number, dragUpPx: number, screenPx: number,
  maxPct: number = PANEL_SNAP_PCT.full, minPct: number = PANEL_SNAP_PCT.peek,
): number {
  if (!(screenPx > 0)) return startPct;
  const pct = Math.min(Math.max(startPct, minPct), maxPct) + (dragUpPx / screenPx) * 100;
  return Math.min(maxPct, Math.max(minPct, pct));
}

export interface PanelStop {
  snap: PanelSnap;
  pct: number;
}

/**
 * The stops the panel can really reach between `minPct` (panelMinPct) and `maxPct`
 * (panelMaxPct), low to high: each one at the height track.css draws it. A stop moved to
 * the same height as a higher one is dropped: the higher name wins, so the top of a drag
 * and of the taps is always "full" (TG8-05).
 */
export function panelStops(maxPct: number = PANEL_SNAP_PCT.full, minPct: number = PANEL_SNAP_PCT.peek): PanelStop[] {
  const capped = ORDER.map((snap) => ({ snap, pct: Math.min(Math.max(PANEL_SNAP_PCT[snap], minPct), maxPct) }));
  return capped.filter((s, i) => !capped.slice(i + 1).some((h) => h.pct === s.pct));
}

/** Where the panel rests once released at `pct`: the nearest stop it can reach. */
export function nearestPanelSnap(pct: number, maxPct: number = PANEL_SNAP_PCT.full, minPct: number = PANEL_SNAP_PCT.peek): PanelSnap {
  return panelStops(maxPct, minPct).reduce((best, s) => (Math.abs(s.pct - pct) < Math.abs(best.pct - pct) ? s : best)).snap;
}

/** The stop a snap really rests at: one moved onto a higher stop counts as that one. */
export function effectivePanelSnap(snap: PanelSnap, maxPct: number = PANEL_SNAP_PCT.full, minPct: number = PANEL_SNAP_PCT.peek): PanelSnap {
  return nearestPanelSnap(Math.min(Math.max(PANEL_SNAP_PCT[snap], minPct), maxPct), maxPct, minPct);
}

/**
 * A tap on the handle (or Enter on a keyboard): one stop up the list panelStops gives,
 * and from the top back to the one below it. A stop that is not in the list counts as
 * the stop at its height.
 */
export function nextPanelSnap(snap: PanelSnap, maxPct: number = PANEL_SNAP_PCT.full, minPct: number = PANEL_SNAP_PCT.peek): PanelSnap {
  const stops = panelStops(maxPct, minPct);
  const at = stops.findIndex((s) => s.snap === effectivePanelSnap(snap, maxPct, minPct));
  const next = at + 1 < stops.length ? stops[at + 1] : stops[Math.max(0, at - 1)];
  return next!.snap;
}

/**
 * True when the next tap lowers the panel, or the panel has only one stop and is at it:
 * the handle says "collapse" and aria-expanded is true (TG8-C4-07).
 */
export function panelTapCollapses(snap: PanelSnap, maxPct: number = PANEL_SNAP_PCT.full, minPct: number = PANEL_SNAP_PCT.peek): boolean {
  const stops = panelStops(maxPct, minPct);
  const here = stops.findIndex((s) => s.snap === effectivePanelSnap(snap, maxPct, minPct));
  const next = stops.findIndex((s) => s.snap === nextPanelSnap(snap, maxPct, minPct));
  return next <= here;
}
