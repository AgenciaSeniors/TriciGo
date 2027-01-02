// ============================================================
// Layout of the ride screens on the home tab (TG-71).
//
// The home tab wraps its ride flows in Screen, whose SafeAreaView padded all
// four edges: the bottom one reserved the iPhone's home indicator as a 34 pt
// band of background. The panel's list stopped above that band, so its last
// button ("Listo" at the end of the ride) showed cut in half with empty space
// under it. These flows leave the bottom edge to their content, which ends
// with the inset plus a margin.
// ============================================================

import type { Edge } from 'react-native-safe-area-context';

/** The safe-area edges the Screen pads for each flow step; undefined is all four. */
const CONTENT_PADS_BOTTOM: ReadonlyArray<Edge> = ['top', 'left', 'right'];

/** Flow steps whose content pads the bottom inset itself. */
const FLOWS_WITH_OWN_BOTTOM = new Set(['active', 'completed']);

export function rideFlowScreenEdges(flowStep: string): ReadonlyArray<Edge> | undefined {
  return FLOWS_WITH_OWN_BOTTOM.has(flowStep) ? CONTENT_PADS_BOTTOM : undefined;
}

/** Space after the last element of a ride panel, above the home indicator inset. */
export const RIDE_PANEL_END_MARGIN = 24;

/** Bottom padding of a ride panel's content: the home indicator inset plus a margin. */
export function rideFlowContentEndPadding(bottomInset: number): number {
  const inset = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  return RIDE_PANEL_END_MARGIN + inset;
}
