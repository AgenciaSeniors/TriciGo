/**
 * The columns the home "Hoy" / "Ayer" queries select. `tip_amount` has to be
 * here: a column left out comes back undefined and the tip counts as 0.
 */
export const HOME_EARNINGS_SELECT = 'final_fare_cup, tip_amount, completed_at';

/** The columns of a completed ride the home "Hoy" / "Ayer" queries select. */
export interface HomeEarningsRow {
  final_fare_cup: number | null;
  tip_amount?: number | null;
}

export interface HomeDayEarnings {
  /** What the driver takes home: fares after commission, plus tips. */
  amount: number;
  trips: number;
  gross: number;
  tips: number;
}

/**
 * Net earnings of one day on the driver home ("Hoy ganaste" / "Ayer ganaste").
 *
 * Fares after the live commission rate, rounded once over the day's total
 * (unchanged from the inline formula this replaced), plus 100% of the tips.
 * The tip goes to the driver whole, as in `tripNetEarnings` and the receipt.
 * Before this, the home queries did not select `tip_amount` and a tip never
 * reached these figures.
 *
 * Still the live rate, not the snapshotted `commission_amount` that the
 * earnings screen reads through `tripNetEarnings`.
 */
export function homeDayEarnings(rows: HomeEarningsRow[], commissionRate: number): HomeDayEarnings {
  let gross = 0;
  let tips = 0;
  for (const r of rows) {
    gross += r.final_fare_cup ?? 0;
    tips += r.tip_amount ?? 0;
  }
  return { amount: Math.round(gross * (1 - commissionRate)) + tips, trips: rows.length, gross, tips };
}
