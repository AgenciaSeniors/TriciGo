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

/** The home screen's floating header: 8 px above the 44 px buttons and 8 px below. */
export const FLOATING_HEADER_H = TRIP_HEADER_H;

export interface TripSheetSizes {
  windowH: number;
  /** Where the sheet stops at the top: the safe-area top plus the floating header. */
  topInset: number;
  /** The safe-area bottom: the footer pads by it (bottomSafeArea). */
  bottomInset: number;
}

/** Reserve real map below the floating header, even at a dynamic content-sized snap point. */
export function tripSheetMapTopInset({ windowH, topInset }: Pick<TripSheetSizes, 'windowH' | 'topInset'>): number {
  return Math.min(windowH, topInset + 96);
}

export function tripSheetSnapPoints({ windowH, topInset, bottomInset }: TripSheetSizes): (number | string)[] {
  const below = Math.max(0, windowH - tripSheetMapTopInset({ windowH, topInset }));
  const lowest = Math.max(Math.round(below * 0.2), SHEET_HANDLE_H + STEP_FOOTER_H + Math.max(0, bottomInset));
  return [lowest, '38%', '90%'];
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
