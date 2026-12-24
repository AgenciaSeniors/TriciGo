/**
 * One notice and one main button per step of the driver's trip (TG-96 point 8; the rule
 * comes from Lucía's TG-108 branch, adapted to the leg's measurement of TG-78).
 *
 * On 6/12, at the destination during the ride, the sheet showed «Llegué al destino» and,
 * above it, the card «¿Ya dejaste al pasajero en su destino?» with «Ya terminé el viaje»:
 * two big orange buttons that meant the same.
 */

import { colors, midnightEmber } from '@tricigo/theme';

/** The step's button at full weight, or stepped back (outlined) while another action leads. */
export type StepEmphasis = 'primary' | 'secondary';

/**
 * The finish phases (useFinishRide) with an answer the driver has to see: the passenger said no,
 * the trail did not prove the ride, support has to look, or it failed. Not «awaiting_rider» (see
 * showFinishBanner) nor «confirm», the driver's own question that «Todavía no» closes.
 */
const FINISH_PHASES_WITH_AN_ANSWER = new Set(['rider_rejected', 'no_proof', 'needs_support', 'error']);

export function finishHasAnswer(phase: string): boolean {
  return FINISH_PHASES_WITH_AN_ANSWER.has(phase);
}

export interface FinishBannerInput {
  status: string;
  /** shouldOfferFinishRide: a step before the arrival at the destination, within its radius. */
  offerFinish: boolean;
  /** The finish was asked and the passenger has not answered: the way back to the sheet. */
  awaitingRider: boolean;
  /**
   * The finish came back with an answer to see (finishHasAnswer). On the phone it can come by the
   * hidden 30 s check, with no toast: the banner is the way back to it.
   */
  finishAnswered: boolean;
  /** During the ride, a stop still to make before the destination. */
  pendingStop: boolean;
}

/**
 * «Ya terminé el viaje» shows when the app is behind the ride: the driver is at the destination
 * on an earlier step (one was missed), or during the ride with a stop still pending. During the
 * ride without stops, «Llegué al destino» takes the driver there, and the banner would be a second
 * button for the same thing, except when the finish already came back with an answer to see (a
 * «no», the trail without proof, support): then it stays, as before this rule. While the passenger
 * has not answered, it shows wherever the driver is.
 */
export function showFinishBanner({ status, offerFinish, awaitingRider, finishAnswered, pendingStop }: FinishBannerInput): boolean {
  if (awaitingRider) return true;
  if (!offerFinish) return false;
  return status !== 'in_progress' || pendingStop || finishAnswered;
}

/** Arrival stays available far from the pin, but only leads within the server's arrival radius. */
export function stepEmphasis({ finishBannerShown, status, withinArrivalRadius }: {
  finishBannerShown: boolean;
  /** Only the destination arrival action is proximity-dependent; stop actions keep their own rule. */
  status?: string;
  withinArrivalRadius?: boolean;
}): StepEmphasis {
  return finishBannerShown || (status === 'in_progress' && !withinArrivalRadius) ? 'secondary' : 'primary';
}

/**
 * The phase colors deep enough for a white label: the brand's 700 (5.6:1) and the green of «Cobrando…»
 * (5.0:1, where black is 3.8:1). On the others white is 2.3 to 4.1:1.
 */
const WHITE_LABEL_ON: readonly string[] = [midnightEmber.accent[700], '#15803D'];

export interface StepButtonLook {
  variant: 'primary' | 'outline';
  forceDark: boolean;
  /** The phase's color as the background, at full weight only; an outlined button has none. */
  style?: { backgroundColor: string; minHeight: number } | { minHeight: number };
  /** What reads on that background at 4.5:1 or more; an outlined button keeps its own. */
  labelColor?: string;
}

/**
 * How the step's button looks at a weight: the full button (in the phase's color, when given), or
 * outlined (dark theme) while the finish banner leads.
 */
export function stepButtonLook(emphasis: StepEmphasis, phaseColor?: string): StepButtonLook {
  if (emphasis === 'secondary') {
    return { variant: 'outline', forceDark: true, ...(phaseColor ? { style: { minHeight: 56 } } : {}) };
  }
  const labelColor = phaseColor && WHITE_LABEL_ON.includes(phaseColor) ? colors.brand.white : colors.brand.black;
  return { variant: 'primary', forceDark: false, labelColor, ...(phaseColor ? { style: { backgroundColor: phaseColor, minHeight: 56 } } : {}) };
}
