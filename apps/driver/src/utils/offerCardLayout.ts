/**
 * The offer card's buttons with large text (TG-109). «No me sirve» does not shrink, so side by
 * side «Aceptar viaje» gets what is left: about 50 dp of a 360 dp phone at 200 %. When the row
 * cannot hold both, each button takes a row of its own.
 */

/** What the card leaves on both sides: the overlay, its own margin, its padding and its border. */
const CARD_SIDES = 2 * (16 + 16 + 18 + 1);
const GAP = 10;

/** True when the two buttons do not fit side by side. Never at the normal text size. */
export function stackOfferActions(windowWidth: number, fontScale: number): boolean {
  if (!(fontScale > 1)) return false;
  // In dp, with the widths of Inter at the normal size: «Não me serve», the longest of the three
  // languages, on one line with its padding and border; and the check mark, its gap and «Aceptar»,
  // the longest first word of the other button.
  const reject = 30 + 96 * fontScale;
  const accept = 26 + 63 * fontScale;
  return reject + GAP + accept > windowWidth - CARD_SIDES;
}
