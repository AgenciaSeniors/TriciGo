/**
 * Opacity of the time and read marks under a chat bubble (TG-57).
 *
 * Measured with the theme tokens of globals.css. Own messages draw
 * --on-primary over --primary: 0.7 gave 4.39:1 in light, under the 4.5:1 of
 * small text; 0.8 gives 5.2:1 in light and 5.9:1 in dark. The other side's
 * messages draw --text-primary over --bg-card, where 0.7 stays above 6:1.
 * The read marks take no opacity of their own: one check against two already
 * tells sent from read, and stacking a second opacity dropped ✓ to 3:1.
 */
export const OWN_MESSAGE_META_OPACITY = 0.8;
export const OTHER_MESSAGE_META_OPACITY = 0.7;

export function messageMetaOpacity(isMine: boolean): number {
  return isMine ? OWN_MESSAGE_META_OPACITY : OTHER_MESSAGE_META_OPACITY;
}
