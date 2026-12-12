/**
 * One notice and one main button per step of the driver's trip (TG-96 point 8; the rule
 * comes from Lucía's TG-108 branch, adapted to the leg's measurement of TG-78).
 *
 * On 6/12, at the destination during the ride, the sheet showed «Llegué al destino» and,
 * above it, the card «¿Ya dejaste al pasajero en su destino?» with «Ya terminé el viaje»:
 * two big orange buttons that meant the same.
 */

/** The step's button at full weight, or stepped back (outlined) while another action leads. */
export type StepEmphasis = 'primary' | 'secondary';

export interface FinishBannerInput {
  status: string;
  /** shouldOfferFinishRide: a step before the arrival at the destination, within its radius. */
  offerFinish: boolean;
  /** The finish was asked and the passenger has not answered: the way back to the sheet. */
  awaitingRider: boolean;
  /** During the ride, a stop still to make before the destination. */
  pendingStop: boolean;
}

/**
 * «Ya terminé el viaje» shows when the app is behind the ride: the driver is at the destination
 * on an earlier step (one was missed), or during the ride with a stop still pending. During the
 * ride without stops, «Llegué al destino» takes the driver there, and the banner would be a second
 * button for the same thing. While the passenger has not answered, it always shows.
 */
export function showFinishBanner({ status, offerFinish, awaitingRider, pendingStop }: FinishBannerInput): boolean {
  if (awaitingRider) return true;
  if (!offerFinish) return false;
  return status !== 'in_progress' || pendingStop;
}

/** The step's button steps back while the finish banner leads: one main button on the sheet. */
export function stepEmphasis({ finishBannerShown }: { finishBannerShown: boolean }): StepEmphasis {
  return finishBannerShown ? 'secondary' : 'primary';
}
