// ============================================================
// "Actividad por hora" (HourlyHeatmap) buckets trips by Cuba's clock (TG-97).
//
// QA Triciclo's four trips were at 2pm, 4pm, 5pm and 7pm in Cuba. On a phone set to
// São Paulo (UTC−3) the chart put them at 3pm, 5pm, 6pm and 8pm: it read the phone's zone.
// ============================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Ride } from '@tricigo/types';
import { queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { HourlyHeatmap } from '../HourlyHeatmap';

const trip = (createdAt: string) => ({ id: createdAt, created_at: createdAt }) as unknown as Ride;

// 14:20, 16:05, 17:40 and 19:59 in Cuba (UTC−4: the 2026–27 summer time extension).
const TRIPS = [
  trip('2026-12-06T18:20:00Z'),
  trip('2026-12-06T20:05:00Z'),
  trip('2026-12-06T21:40:00Z'),
  trip('2026-12-06T23:59:00Z'),
];

let tz: string | undefined;
beforeEach(() => {
  tz = process.env.TZ;
  process.env.TZ = 'America/Sao_Paulo';
});
afterEach(() => {
  process.env.TZ = tz;
});

describe('HourlyHeatmap', () => {
  it('puts each trip at its hour in Cuba, not the phone\'s', async () => {
    await renderScreen(HourlyHeatmap, { trips: TRIPS });

    // The peak chips: the first three hours with trips, all with one.
    expect(queryAllByText('2pm (1)')).toHaveLength(1);
    expect(queryAllByText('4pm (1)')).toHaveLength(1);
    expect(queryAllByText('5pm (1)')).toHaveLength(1);
    expect(queryAllByText('3pm (1)')).toHaveLength(0);
    expect(queryAllByText('6pm (1)')).toHaveLength(0);
  });
});
