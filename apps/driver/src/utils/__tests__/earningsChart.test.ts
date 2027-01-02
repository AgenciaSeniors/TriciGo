import { describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { earningsChartSeries, type WeekdayLabels } from '../earningsChart';

const DAYS: WeekdayLabels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function trip(completedAt: Date, fare: number, commission: number): Ride {
  return {
    id: `r-${completedAt.getTime()}`,
    created_at: completedAt.toISOString(),
    completed_at: completedAt.toISOString(),
    final_fare_cup: fare,
    estimated_fare_cup: fare,
    tip_amount: 0,
    commission_amount: commission,
  } as unknown as Ride;
}

describe('earningsChartSeries', () => {
  // Thursday 10 December 2026, 15:00 on the phone's clock.
  const now = new Date(2026, 11, 10, 15, 0, 0);

  it('week: Monday to Sunday, 0 on days without trips, today marked', () => {
    const series = earningsChartSeries(
      [trip(new Date(2026, 11, 10, 9, 0), 2000, 300), trip(new Date(2026, 11, 8, 20, 0), 1000, 150)],
      'week',
      0.15,
      DAYS,
      now,
    );
    expect(series.map((p) => p.label)).toEqual(DAYS);
    expect(series.map((p) => p.value)).toEqual([0, 850, 0, 1700, 0, 0, 0]);
    expect(series.map((p) => p.isToday)).toEqual([false, false, false, true, false, false, false]);
  });

  it('week: a Sunday belongs to the week that started the Monday before', () => {
    const sunday = new Date(2026, 11, 13, 22, 0);
    const series = earningsChartSeries([trip(sunday, 1000, 150)], 'week', 0.15, DAYS, sunday);
    expect(series[6]).toEqual({ label: 'Dom', value: 850, isToday: true });
  });

  it('month: one bar per day with trips, in date order', () => {
    const series = earningsChartSeries(
      [trip(new Date(2026, 11, 10, 9, 0), 2000, 300), trip(new Date(2026, 11, 6, 9, 0), 1000, 150)],
      'month',
      0.15,
      DAYS,
      now,
    );
    expect(series.map((p) => p.label)).toEqual(['06/12', '10/12']);
    expect(series.map((p) => p.isToday)).toEqual([false, true]);
  });

  it('day: no bars (that view has no chart)', () => {
    expect(earningsChartSeries([trip(now, 2000, 300)], 'day', 0.15, DAYS, now)).toEqual([]);
  });
});
