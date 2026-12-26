import type { DriverAcceptanceTrendDay } from '@tricigo/types';

/** With fewer counted offers a percentage says nothing (the same minimum as acceptance_rate, 00853). */
const MIN_COUNTED_OFFERS = 5;
const DROP_POINTS = 15;

/** Accepted / counted (0..1) of each day; null on a day without offers, which is not a 0 %. */
export function acceptanceBars(days: DriverAcceptanceTrendDay[]): (number | null)[] {
  return days.map((d) => (d.counted_count > 0 ? d.accepted_count / d.counted_count : null));
}

/** How many points the rate of the last 7 days fell from the 7 days before, when it fell more than 15. */
export function weeklyAcceptanceDrop(days: DriverAcceptanceTrendDay[]): number | null {
  const rate = (week: DriverAcceptanceTrendDay[]) => {
    const counted = week.reduce((sum, d) => sum + d.counted_count, 0);
    if (counted < MIN_COUNTED_OFFERS) return null;
    return (100 * week.reduce((sum, d) => sum + d.accepted_count, 0)) / counted;
  };
  const last = rate(days.slice(-7));
  const before = rate(days.slice(-14, -7));
  if (last == null || before == null) return null;
  // Only the number shown is rounded: 15.4 is more than 15. The rest is the noise of a division.
  const drop = before - last;
  return drop > DROP_POINTS + 1e-9 ? Math.round(drop) : null;
}
