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

/** The footer's own padding: 8 px above and 8 px below what is pinned (DraggableSheet). */
export const SHEET_FOOTER_PAD = 16;

/**
 * What the scrolling content keeps above the pinned footer with the sheet all the way up: most of a
 * row of the toolbar (call, chat, SOS), so any row can be scrolled into view and tapped (TG-109).
 */
export const MIN_SHEET_CONTENT_H = 40;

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
  /**
   * How much of the footer is the money line (TG-109), when it is pinned there. The three heights
   * grow by it, up to the room there is, so it does not take the place of what scrolls.
   */
  moneyH?: number;
}

function knownHeight(h: number): number {
  return Number.isFinite(h) ? Math.max(0, Math.ceil(h)) : 0;
}

/** Reserve real map below the floating header, even at a dynamic content-sized snap point. */
export function tripSheetMapTopInset({ windowH, topInset }: Pick<TripSheetSizes, 'windowH' | 'topInset'>): number {
  return Math.min(windowH, topInset + 96);
}

/**
 * The lowest snap point holds the handle and the whole pinned footer; the other two never go below
 * it either, so the footer is in view at every stop. Never more than the room below the header.
 */
export function tripSheetSnapPoints({ windowH, topInset, bottomInset, footerH = 0, moneyH = 0 }: TripSheetSizes): (number | string)[] {
  const below = Math.max(0, windowH - tripSheetMapTopInset({ windowH, topInset }));
  const footer = Math.max(STEP_FOOTER_H + Math.max(0, bottomInset), Number.isFinite(footerH) ? Math.ceil(footerH) : 0);
  const needed = SHEET_HANDLE_H + footer;
  const lowest = Math.max(Math.round(below * 0.2), below > 0 ? Math.min(needed, below) : needed);
  const money = knownHeight(moneyH);
  const middle = Math.min(below, Math.round(below * 0.38) + money);
  const top = Math.min(below, Math.round(below * 0.9) + money);
  // A footer taller than 90% of the room (large text) lifts the top snap too. A footer taller than
  // all the room below the header gets that room at every snap: the sheet never covers the header,
  // and what does not fit stays below the screen edge.
  return [
    lowest,
    middle > lowest ? (money > 0 ? middle : '38%') : lowest,
    top > lowest ? (money > 0 ? top : '90%') : lowest,
  ];
}

/**
 * The trip summary's two heights (TG-109): it opens with the whole money card above the system bar,
 * and at least at half the room below the header, as before. `moneyBottom` is where the card ends
 * inside the content; until it is measured (0), half the room.
 */
export function tripSummarySnapPoints({ windowH, topInset, bottomInset, moneyBottom }: Pick<TripSheetSizes, 'windowH' | 'topInset' | 'bottomInset'> & {
  moneyBottom: number;
}): (number | string)[] {
  const below = Math.max(0, windowH - tripSheetMapTopInset({ windowH, topInset }));
  const card = knownHeight(moneyBottom);
  const needed = card > 0 ? Math.min(below, SHEET_HANDLE_H + card + Math.max(0, bottomInset)) : 0;
  if (needed <= below * 0.5) return ['50%', '90%'];
  return [needed, needed < below * 0.9 ? '90%' : needed];
}

/**
 * Whether the money line can be pinned above the step action (TG-109): with the sheet all the way
 * up there still has to be a row of what scrolls. It does not fit on a small phone while the wait
 * for the passenger is pinned too (TG-160) or with very large text: the line then goes back to the
 * content, and the wait and the action stay in view. A height not measured yet counts as 0, and a
 * window not known yet (0) as one with room.
 */
export function fitsPinnedMoney({ windowH, topInset, bottomInset, stepH, moneyH }: {
  windowH: number;
  topInset: number;
  bottomInset: number;
  /** What else is pinned: the step action, and the arrival wait above it. */
  stepH: number;
  moneyH: number;
}): boolean {
  if (!(windowH > 0)) return true;
  const below = Math.max(0, windowH - tripSheetMapTopInset({ windowH, topInset }));
  const footer = SHEET_FOOTER_PAD + Math.max(0, bottomInset) + knownHeight(stepH) + knownHeight(moneyH);
  return SHEET_HANDLE_H + footer + MIN_SHEET_CONTENT_H <= below;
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
