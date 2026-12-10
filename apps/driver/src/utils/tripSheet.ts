/**
 * Heights of the trip sheet (TG-108).
 *
 * The sheet opened at 38 % of the screen, with the step's action below the fold under the
 * navigation banner, the stepper, the title and the passenger card, and its top position went up
 * behind the floating header. Now:
 *   - the sheet never goes above the header (the top inset is the header's bottom edge);
 *   - its lowest position is the measured height of the step block (banner, title, action), so
 *     the action is in view at the height the sheet opens with;
 *   - the map's camera keeps the driver above the sheet, with a bottom padding equal to the
 *     sheet's height.
 */

/** Height of the sheet's drag handle area (@gorhom/bottom-sheet default). */
export const SHEET_HANDLE_H = 24;
/** Breathing room under the step block. */
const BLOCK_MARGIN = 12;
/** The lowest snap never takes more than this share of the space below the header. */
const MAX_FIRST_SHARE = 0.6;
/** Before the step block is measured, the sheet opens at this share. */
const FALLBACK_FIRST_SHARE = 0.38;
const MIN_FIRST = 140;
const MIN_GAP = 80;

export interface TripSheetSnapInput {
  /** Measured height of the step block, or null before the first layout. */
  stepBlockH: number | null;
  windowH: number;
  /** Bottom edge of the floating header, from the top of the screen. */
  topInset: number;
}

/** Three ascending heights in px: the step block, about half the screen, and up to the header. */
export function tripSheetSnapPoints({ stepBlockH, windowH, topInset }: TripSheetSnapInput): number[] {
  const available = Math.max(0, windowH - topInset);
  const firstWanted = stepBlockH != null && stepBlockH > 0
    ? stepBlockH + SHEET_HANDLE_H + BLOCK_MARGIN
    : available * FALLBACK_FIRST_SHARE;
  const first = Math.round(Math.min(Math.max(firstWanted, MIN_FIRST), available * MAX_FIRST_SHARE));
  const top = Math.round(available);
  const middle = Math.round(Math.max(first + MIN_GAP, available * 0.5));
  return middle + MIN_GAP <= top ? [first, middle, top] : [first, top];
}

/**
 * The measured block moves a few px with every re-render of the banner; a new snap point makes the
 * sheet and the camera move. Heights are rounded to 8 px.
 */
export function roundBlockHeight(h: number): number {
  return Math.ceil(h / 8) * 8;
}
