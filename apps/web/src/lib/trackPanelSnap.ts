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

/** Where the panel rests once released at `pct`. */
export function nearestPanelSnap(pct: number): PanelSnap {
  return ORDER.reduce((best, snap) =>
    Math.abs(PANEL_SNAP_PCT[snap] - pct) < Math.abs(PANEL_SNAP_PCT[best] - pct) ? snap : best);
}

/** A tap on the handle (or Enter on a keyboard): one step up, and from the top back to the middle. */
export function nextPanelSnap(snap: PanelSnap): PanelSnap {
  return snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half';
}
