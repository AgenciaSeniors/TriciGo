import { sheetMaxForFreeStrip } from '@tricigo/utils';

/**
 * The heights the driver's trip sheet stops at (TG-96 point 12).
 *
 * With `topInset` (the sheet stops under the floating header), gorhom takes the percentage snap
 * points of the height below the header, so the lowest one (20 %) got shorter. On an Android
 * phone with 3-button navigation it no longer held the handle and the pinned step action: on a
 * 360x720 screen, 127 px for 144. The lowest height is now at least the handle plus the pinned
 * action; the other two stay as they were.
 */

/**
 * The floating header over the map during a trip and on its summary, below the status bar: 8 px of
 * top padding, the 44 px buttons and 8 px under them (apps/driver/app/(tabs)/index.tsx).
 */
export const TRIP_HEADER_H = 60;

/** Where the trip sheets stop at the top: the safe-area top plus the floating header. */
export function tripSheetTopInset(safeAreaTop: number): number {
  return Math.max(0, safeAreaTop) + TRIP_HEADER_H;
}

/** gorhom's default handle height. */
export const SHEET_HANDLE_H = 24;

/** The pinned step action: 8 px above, the 56 px button (size lg), 8 px below (DraggableSheet). */
export const STEP_FOOTER_H = 72;

/** The step action alone, at 100 % text: what the footer holds until it is measured. */
export const STEP_ACTION_H = 56;

/** Between the arrival wait and the step action under it, both pinned (TG-403). */
export const ARRIVAL_PANEL_GAP = 8;

/** The home screen's floating header: 8 px above the 44 px buttons and 8 px below. */
export const FLOATING_HEADER_H = TRIP_HEADER_H;

export interface TripSheetSizes {
  windowH: number;
  /** Where the sheet stops at the top: the safe-area top plus the floating header. */
  topInset: number;
  /** The safe-area bottom: the footer pads by it (bottomSafeArea). */
  bottomInset: number;
  /**
   * The pinned footer as measured, safe area included (DraggableSheet onFooterHeight). It grows
   * when more than the step action is pinned (the arrival wait, TG-160) or with larger text. Zero
   * or unknown: the step action alone (STEP_FOOTER_H plus the safe area).
   */
  footerH?: number;
}

/** Reserve real map below the floating header, even at a dynamic content-sized snap point. */
export function tripSheetMapTopInset({ windowH, topInset }: Pick<TripSheetSizes, 'windowH' | 'topInset'>): number {
  return Math.min(windowH, topInset + 96);
}

/** Between two heights that the footer pushes together: more than a touch on the handle moves the sheet. */
const SNAP_STEP = 24;

/**
 * The lowest snap point holds the handle and the whole pinned footer; the other two are always above it,
 * so the footer is in view at every stop. Never more than the room below the header.
 *
 * The three are never the same height. gorhom keeps the driver's place as an index, and after moving it takes
 * the first height equal to where it stopped: with the arrival wait in the footer the lowest one reached the
 * middle, the place became the lowest, and once the passenger answered the sheet stayed down (TG-403).
 */
export function tripSheetSnapPoints({ windowH, topInset, bottomInset, footerH = 0 }: TripSheetSizes): (number | string)[] {
  const below = Math.max(0, windowH - tripSheetMapTopInset({ windowH, topInset }));
  const footer = Math.max(STEP_FOOTER_H + Math.max(0, bottomInset), Number.isFinite(footerH) ? Math.ceil(footerH) : 0);
  const needed = SHEET_HANDLE_H + footer;
  // No room, or the window's height is not known yet.
  if (below <= 2) return [needed, needed + SNAP_STEP, needed + 2 * SNAP_STEP];
  const middle = Math.round(below * 0.38);
  const top = Math.round(below * 0.9);
  // A footer taller than the room gets all of it but a pixel for each of the other two; what does not fit
  // stays below the screen edge, and the sheet never covers the header.
  const lowest = Math.min(Math.max(Math.round(below * 0.2), needed), below - 2);
  // A tall footer (large text) lifts the top one too.
  const highest = Math.min(below, Math.max(top, lowest + 2 * SNAP_STEP));
  return [
    lowest,
    middle >= lowest + SNAP_STEP ? '38%' : Math.min(lowest + SNAP_STEP, Math.floor((lowest + highest) / 2)),
    highest === top ? '90%' : highest,
  ];
}

/**
 * The most the arrival wait can take of the pinned footer (TG-403): the room below the header, less the
 * handle, the footer's own padding and the step action. With large text on a small phone the wait scrolls
 * inside itself; without a limit it pushed the step action out of the screen. Undefined while the window's
 * height is not known: no limit, rather than a wait of no height.
 */
export function arrivalPanelMaxHeight(
  { windowH, topInset, bottomInset }: Omit<TripSheetSizes, 'footerH'>,
  stepActionH: number,
): number | undefined {
  if (!(windowH > 0)) return undefined;
  const below = Math.max(0, windowH - tripSheetMapTopInset({ windowH, topInset }));
  const footerPadding = STEP_FOOTER_H - STEP_ACTION_H + Math.max(0, bottomInset);
  // 2: what the lowest snap point leaves for the other two (tripSheetSnapPoints).
  return Math.max(0, Math.floor(below - 2 - SHEET_HANDLE_H - footerPadding - ARRIVAL_PANEL_GAP - stepActionH));
}

/** Pixel height of a settled sheet, using the same snap points as the trip view. */
export function tripSheetHeight(sizes: TripSheetSizes, index: number): number {
  if (index < 0) return 0;
  const point = tripSheetSnapPoints(sizes)[index] ?? '38%';
  const belowHeader = Math.max(0, sizes.windowH - tripSheetMapTopInset(sizes));
  return typeof point === 'number' ? point : belowHeader * parseFloat(point) / 100;
}

/** Keep the camera in the uncovered map, including when the sheet changes snap point. */
export function tripMapPadding(sizes: TripSheetSizes, sheetHeight: number) {
  const paddingTop = sizes.topInset + 12;
  const maxSheetHeight = Math.max(0, sizes.windowH - tripSheetMapTopInset(sizes));
  return {
    paddingTop,
    paddingRight: 24,
    // Match the physical sheet limit, including content-sized snaps and stale measurements.
    paddingBottom: Math.min(Math.max(0, sheetHeight), maxSheetHeight) + 16,
    paddingLeft: 24,
  };
}

/** The web panel's handle: 12 px above the 4 px bar and 8 px under it (DraggableSheet). */
export const WEB_SHEET_HANDLE_H = 24;
/** One usable row of a sheet's content: a card or a button with its margins. */
export const SHEET_USABLE_ROW = 56;

/**
 * TG8-C3-06/07: the tallest a trip panel may be on the web, in this order: its fixed content
 * (`fixed`: the handle and a pinned footer, measured) plus one usable row first; then the
 * logo's strip under what covers the map's top (`top`, the floating header, measured). When
 * both do not fit, `undefined`: the panel keeps master's 85 %, and its content scrolls.
 */
export function webTripSheetMax(m: { screenHeight: number | null | undefined; top: number; fixed: number }): number | undefined {
  if (typeof m.screenHeight !== 'number' || !Number.isFinite(m.screenHeight) || m.screenHeight <= 0) return undefined;
  const cap = sheetMaxForFreeStrip({ containerHeight: m.screenHeight, top: m.top, wanted: m.screenHeight * 0.85 });
  return cap >= m.fixed + SHEET_USABLE_ROW ? cap : undefined;
}
