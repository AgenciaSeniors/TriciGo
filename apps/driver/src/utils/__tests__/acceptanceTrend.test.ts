import { describe, expect, it } from 'vitest';
import type { DriverAcceptanceTrendDay } from '@tricigo/types';
import { acceptanceBars, weeklyAcceptanceDrop } from '../acceptanceTrend';

/** Days in order, each [accepted, counted]. */
const days = (list: [number, number][]): DriverAcceptanceTrendDay[] =>
  list.map(([accepted_count, counted_count], i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, accepted_count, counted_count }));
const week = (accepted: number, counted: number): [number, number][] => [[accepted, counted], ...Array<[number, number]>(6).fill([0, 0])];

describe('acceptanceBars', () => {
  it('draws nothing on a day without offers and a zero on a day he let them all expire', () => {
    expect(acceptanceBars(days([[0, 0], [0, 3], [1, 2]]))).toEqual([null, 0, 0.5]);
  });
});

describe('weeklyAcceptanceDrop', () => {
  it('compares the offers of the two weeks, not the average of their days', () => {
    // 8 of 10, then 5 of 10: 30 points. Day by day the averages would be 0.11 and 0.07.
    expect(weeklyAcceptanceDrop(days([...week(8, 10), ...week(5, 10)]))).toBe(30);
  });
  it('says nothing up to 15 points, when it goes up, or with fewer than 5 offers in one of the weeks', () => {
    expect(weeklyAcceptanceDrop(days([...week(13, 20), ...week(10, 20)]))).toBeNull();
    expect(weeklyAcceptanceDrop(days([...week(1, 10), ...week(9, 10)]))).toBeNull();
    expect(weeklyAcceptanceDrop(days([...week(4, 4), ...week(0, 10)]))).toBeNull();
    expect(weeklyAcceptanceDrop(days([...week(10, 10), ...week(0, 4)]))).toBeNull();
  });
  it('compares before it rounds: 5 of 5 and then 11 of 13 is a fall of 15.4 points', () => {
    expect(weeklyAcceptanceDrop(days([...week(5, 5), ...week(11, 13)]))).toBe(15);
  });
  it('a fall of exactly 15 points stays silent, also when the two rates do not end', () => {
    // 58.333… and 43.333…
    expect(weeklyAcceptanceDrop(days([...week(7, 12), ...week(13, 30)]))).toBeNull();
  });
  it('looks at the last 14 days only, and says nothing without them', () => {
    expect(weeklyAcceptanceDrop(days([...week(0, 50), ...week(8, 10), ...week(5, 10)]))).toBe(30);
    expect(weeklyAcceptanceDrop([])).toBeNull();
    expect(weeklyAcceptanceDrop(days(week(0, 10)))).toBeNull();
  });
});
