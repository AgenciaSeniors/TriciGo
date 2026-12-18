/**
 * The heights of the driver's home sheet and what they leave of the map (TG-110 point 1).
 *
 * The sheet used to open at a fixed 45 % and go up to 85 % of the whole screen, under the floating
 * header; "Conectarme" sat after the greeting and the notices, so it could end up out of view, and
 * the camera and the recenter button assumed a 45 % sheet whatever its real height. Now:
 *  - "Conectarme" (or "Pausar" / "Desconectar" online) is pinned to the bottom of the sheet
 *    (DraggableSheet's footer), in view at every height;
 *  - the sheet opens at the height of what it must show (the day's numbers, the state, the one
 *    notice) plus the pinned action, measured on screen;
 *  - it stops under the header (topInset), and every height is in pixels of the room below it;
 *  - the camera's bottom padding and the recenter button follow the sheet's real height.
 */

/** gorhom's handle. */
export const HOME_SHEET_HANDLE_H = 24;
/**
 * The map the sheet always leaves under the header (TG-110 B4): room for the driver's marker and
 * the recenter button (44 pt, 16 pt above the sheet), also with large text. Content taller than
 * what is left scrolls inside the sheet, with the action pinned at its bottom.
 */
export const HOME_SHEET_MIN_MAP_H = 160;
/** The recenter button and the gap it keeps under the header. */
const RECENTER_H = 44;
const RECENTER_GAP = 8;
/** The most the sheet covers of the room below the header. */
const MAX_SHARE = 0.85;
/** Before the content is measured. */
const FALLBACK_SHARE = 0.45;

export interface HomeSheetSizes {
  /** The screen's height above the tab bar. */
  containerH: number;
  /** Where the sheet stops at the top: the safe-area top plus the floating header. */
  topInset: number;
  /** What the sheet must show when it opens, measured (0 while unknown). */
  peekH: number;
  /** The pinned action with its padding, measured (0 while unknown). */
  footerH: number;
}

/** Pixel snap points, lowest first: the measured opening height, and most of the room. */
export function homeSheetSnapPoints({ containerH, topInset, peekH, footerH }: HomeSheetSizes): number[] {
  const room = Math.max(0, containerH - topInset);
  // The pinned action (with the handle) is never cut; above that, the map keeps its minimum.
  const actionOnly = footerH > 0 ? HOME_SHEET_HANDLE_H + Math.round(footerH) : 0;
  const cap = Math.min(room, Math.max(actionOnly, room - HOME_SHEET_MIN_MAP_H));
  const high = Math.min(cap, Math.round(room * MAX_SHARE));
  const measured = peekH > 0 && footerH > 0;
  const lowest = Math.min(cap, measured
    ? HOME_SHEET_HANDLE_H + Math.round(peekH) + Math.round(footerH)
    : Math.round(room * FALLBACK_SHARE));
  return lowest >= high ? [lowest] : [lowest, high];
}

/** The sheet's height at a snap index (0 when closed). */
export function homeSheetHeightAt(points: readonly number[], index: number): number {
  if (index < 0) return 0;
  return points[Math.min(index, points.length - 1)] ?? 0;
}

/**
 * The camera padding and the recenter button's offset for a sheet of `sheetH`. The map is drawn
 * window-tall, so its bottom edge lies under the tab bar: the distance from it to the sheet's top
 * edge is the tab bar plus the sheet.
 */
export function homeMapInsets({
  windowH,
  containerH,
  topInset,
  sheetH,
}: { windowH: number; containerH: number; topInset: number; sheetH: number }) {
  const underTabBar = Math.max(0, windowH - containerH);
  const paddingBottom = Math.max(0, sheetH) + underTabBar;
  // Never under the header (B4): where the sheet leaves no room, the button sits on its edge.
  const highestBottom = Math.max(0, windowH - topInset - RECENTER_H - RECENTER_GAP);
  return { paddingTop: topInset, paddingBottom, recenterBottom: Math.min(paddingBottom + 16, highestBottom) };
}

/** The sheet content's top padding (HomeBottomSheet) and DraggableSheet's footer padding (8 + 8). */
const CONTENT_TOP_PAD = 4;
const FOOTER_PAD = 16;
/** Heights used until the sheet has measured them (the online sheet at normal text size). */
const EST = { summaryH: 96, actionH: 48, fullH: 96, compactH: 52 } as const;

export type HomeAutoNavLayout = 'full' | 'compact' | 'suspended';

/**
 * How the auto-navigation countdown sits in the pinned footer (TG-110 m2 B5). The pinned footer
 * is never cut, so a tall countdown on a small screen left no room for the day's numbers: on a
 * 320×480 phone the sheet's cap equalled the handle plus the footer, 0 pt of content. Now the
 * countdown is shown only when the summary (balance and today), the state's action and the
 * countdown all fit above the map reserve: the full banner if it fits, a one-row countdown with
 * "Quedarme aquí" if only that fits, and otherwise no auto-navigation ('suspended': nothing counts
 * and the navigation app never opens) until the screen leaves room. Heights not measured yet
 * (0) use estimates; an unknown window height (0, only before the first layout) keeps the banner.
 */
export function homeAutoNavLayout({
  containerH,
  topInset,
  summaryH,
  actionH,
  fullH,
  compactH,
}: {
  containerH: number;
  topInset: number;
  summaryH: number;
  actionH: number;
  fullH: number;
  compactH: number;
}): HomeAutoNavLayout {
  // The window's height is not known yet (0): nothing to size against, keep the banner.
  if (containerH <= 0) return 'full';
  const room = Math.max(0, containerH - topInset);
  const cap = room - HOME_SHEET_MIN_MAP_H;
  const base = HOME_SHEET_HANDLE_H + CONTENT_TOP_PAD + (summaryH || EST.summaryH) + (actionH || EST.actionH) + FOOTER_PAD;
  if (base + (fullH || EST.fullH) <= cap) return 'full';
  if (base + (compactH || EST.compactH) <= cap) return 'compact';
  return 'suspended';
}
