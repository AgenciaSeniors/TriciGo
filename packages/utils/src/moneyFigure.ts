// ============================================================
// What a screen may say about an amount of a ride (TG-109).
//
// In a ride paid in cash the money goes from hand to hand, so a figure that is wrong costs somebody
// money. Three rounds of review found the same mistake on one screen after another: it said an
// amount nobody had confirmed. So an amount is one of three things and nothing else:
//   - confirmed: the server recorded it. It is said as it is.
//   - estimated: it can still change. It is said with "~".
//   - unknown: it is not said.
// Which one it is, is decided once: ridePayment.ts for the rider and the web, driverPayment.ts for
// the driver. A screen writes the figure with sayFigure and never decides on its own.
// ============================================================

import type { RideChargeKind } from './farePresentation';

export type MoneyFigure =
  | { certainty: 'confirmed' | 'estimated'; cup: number }
  | { certainty: 'unknown'; cup: null };

function whole(cup: number | null | undefined): number {
  const value = Number(cup);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/** The server recorded it. */
export function confirmedFigure(cup: number): MoneyFigure {
  return { certainty: 'confirmed', cup: whole(cup) };
}

/** It can still change. */
export function estimatedFigure(cup: number): MoneyFigure {
  return { certainty: 'estimated', cup: whole(cup) };
}

/** Nobody told this device, or what it has does not add up. */
export const UNKNOWN_FIGURE: MoneyFigure = { certainty: 'unknown', cup: null };

/** "2,600 CUP" when it is confirmed, "~2,600 CUP" while it is an estimate, null when it is not known. */
export function sayFigure(figure: MoneyFigure, format: (cup: number) => string): string | null {
  if (figure.certainty === 'unknown') return null;
  return `${figure.certainty === 'estimated' ? '~' : ''}${format(figure.cup)}`;
}

/** An amount of a fare breakdown (rideFareBreakdown): the estimate of a ride that is not charged yet, or what was charged. */
export const fareFigure = (kind: RideChargeKind, cup: number): MoneyFigure =>
  (kind === 'estimated' ? estimatedFigure(cup) : confirmedFigure(cup));
