// ============================================================
// Bars of the Earnings chart (TG-97, improvement 9).
//
// The chart used to draw one bar per day that had trips, so a week with trips
// on one day showed a single bar and no other day. The week now has its seven
// days, Monday to Sunday, with 0 on the days without trips. The month keeps one
// bar per day with trips, in date order: the old code sorted the "dd/mm" text,
// which put "10/12" before "6/12" where the phone does not pad the day.
//
// Days are counted on the phone's clock, the same clock getDateRange uses to
// fetch the trips (useEarningsData), so every fetched trip lands on a bar.
// ============================================================

import type { Ride } from '@tricigo/types';
import { tripNetEarnings } from './tripNetEarnings';

export interface EarningsChartPoint {
  label: string;
  /** Null when the net of a trip of that day is not known: the day has no bar. */
  value: number | null;
  isToday: boolean;
}

/** Monday to Sunday, the labels under the week's bars. */
export type WeekdayLabels = readonly [string, string, string, string, string, string, string];

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Monday 00:00 of the week `now` falls in (the week getDateRange('week') fetches). */
function mondayOf(now: Date): Date {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

/**
 * The bars for `period`: seven for the week, one per day with trips for the
 * month, none for the day (that view has no chart). Each bar is the NET the
 * driver took home that day, like the totals above it.
 */
export function earningsChartSeries(
  trips: Ride[],
  period: 'day' | 'week' | 'month',
  commissionRate: number,
  weekdayLabels: WeekdayLabels,
  now: Date = new Date(),
): EarningsChartPoint[] {
  if (period === 'day') return [];

  const totals = new Map<string, number | null>();
  for (const trip of trips) {
    const key = dayKey(new Date(trip.completed_at ?? trip.created_at));
    const sum = totals.has(key) ? totals.get(key)! : 0;
    const net = tripNetEarnings(trip, commissionRate);
    totals.set(key, sum === null || net === null ? null : sum + net);
  }
  const todayKey = dayKey(now);

  if (period === 'week') {
    const monday = mondayOf(now);
    return weekdayLabels.map((label, i) => {
      const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const key = dayKey(day);
      return { label, value: totals.has(key) ? totals.get(key)! : 0, isToday: key === todayKey };
    });
  }

  return Array.from(totals.keys())
    .sort()
    .map((key) => {
      const [, month, day] = key.split('-');
      return { label: `${day}/${month}`, value: totals.get(key)!, isToday: key === todayKey };
    });
}
