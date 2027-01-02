import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultScheduleAt, formatScheduledAt, formatScheduledDay, formatScheduledHour, isScheduledRideLive, isWaitingForItsTime, scheduledRideMayMove, scheduleDayToCalendar, scheduleFromField, scheduleFromPicker, scheduleLimits,
  scheduleProblem, scheduleToField, scheduleToPicker, scheduleWithDay, SCHEDULE_MAX_ADVANCE_DAYS, SCHEDULE_PICKER_TIME_ZONE, SCHEDULE_MIN_ADVANCE_MIN, SCHEDULE_PROBLEM_TEXT,
  waitStartsAt,
} from '../scheduleRide';

const NOW = Date.parse('2026-12-10T15:02:30Z'); // 11:02 in Cuba
const MIN = 60_000;
const at = (ms: number) => new Date(NOW + ms);

const realTz = process.env.TZ;
afterEach(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

describe('how far ahead a ride can be scheduled', () => {
  it('between 30 minutes and 7 days', () => {
    expect(scheduleProblem(at(15 * MIN), NOW)).toBe('too_soon');
    expect(scheduleProblem(at(-60 * MIN), NOW)).toBe('too_soon');
    expect(scheduleProblem(at(30 * MIN), NOW)).toBeNull();
    expect(scheduleProblem(at(29.5 * MIN), NOW)).toBeNull(); // chosen 30 s ago
    expect(scheduleProblem(at(7 * 24 * 60 * MIN), NOW)).toBeNull();
    expect(scheduleProblem(at(7 * 24 * 60 * MIN + MIN), NOW)).toBe('too_far');
    expect(scheduleProblem(null, NOW)).toBe('invalid');
    expect(scheduleProblem(new Date(Number.NaN), NOW)).toBe('invalid');
  });

  it('what the field offers is accepted', () => {
    const { min, max } = scheduleLimits(NOW);
    for (const d of [min, max, defaultScheduleAt(NOW)]) expect(scheduleProblem(d, NOW)).toBeNull();
    expect(defaultScheduleAt(NOW).toISOString()).toBe('2026-12-10T16:05:00.000Z');
  });

  it('the server has the same limits and the same sentences (tg_rides_schedule_window)', () => {
    const dir = join(__dirname, '../../../../supabase/migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse();
    const sql = files.map((f) => readFileSync(join(dir, f), 'utf8')).find((s) => s.includes('FUNCTION public.tg_rides_schedule_window()'))!;
    expect(sql).toContain(`c_min_advance CONSTANT interval := interval '${SCHEDULE_MIN_ADVANCE_MIN} minutes'`);
    expect(sql).toContain(`c_max_advance CONSTANT interval := interval '${SCHEDULE_MAX_ADVANCE_DAYS} days'`);
    expect(sql).toContain(SCHEDULE_PROBLEM_TEXT.too_soon);
    expect(sql).toContain(SCHEDULE_PROBLEM_TEXT.too_far);
  });
});

describe("the hour is Cuba's, whatever the zone of the device", () => {
  it.each(['America/Sao_Paulo', 'Europe/Madrid', 'America/Havana', 'UTC'])('%s', (zone) => {
    process.env.TZ = zone;
    // 8:30 at night in Cuba, which kept UTC-4 this winter.
    const instant = '2026-12-11T00:30:00.000Z';
    expect(scheduleFromField('2026-12-10T20:30')!.toISOString()).toBe(instant);
    expect(scheduleToField(new Date(instant))).toBe('2026-12-10T20:30');
    const picker = scheduleToPicker(new Date(instant));
    expect([picker.getUTCDate(), picker.getUTCHours(), picker.getUTCMinutes()]).toEqual([10, 20, 30]);
    expect(scheduleFromPicker(picker)!.toISOString()).toBe(instant);
    expect(formatScheduledAt(instant)).toMatch(/jue.*10.*dic.*8:30\sp\.\sm\./);
  });

  // What joins the two depends on the phone: each is asked for, and none is cut out of the other (TG-38).
  it.each([
    ['es', 'jue, 10 dic', '8:30 p. m.'],
    ['en', 'Thu, Dec 10', '8:30 PM'],
    ['pt', 'qui., 10 de dez.', '8:30 PM'],
  ])('the day and the hour, each on its own (%s)', (language, day, hour) => {
    process.env.TZ = 'Europe/Madrid';
    const instant = '2026-12-11T00:30:00.000Z';
    expect(formatScheduledDay(instant, language)).toBe(day);
    expect(formatScheduledHour(new Date(instant), language).replace(/\s/g, ' ')).toBe(hour);
  });

  it.each(['Pacific/Honolulu', 'Pacific/Auckland'])("keeps a New Year pickup when the phone calendar changes year (%s)", (zone) => {
    process.env.TZ = zone;
    // 23:45 on Dec 31 in Cuba. The earliest pickup crosses both midnight and the year.
    const now = Date.parse('2027-01-01T03:45:00Z');
    const pickup = '2027-01-01T04:15:00.000Z';
    const field = '2027-01-01T00:15';
    const { min } = scheduleLimits(now);
    expect(scheduleToField(min)).toBe(field);
    expect(scheduleFromField(field)?.toISOString()).toBe(pickup);

    const previousDay = scheduleFromField('2026-12-31T00:15')!;
    const picked = scheduleWithDay(previousDay, scheduleDayToCalendar(min))!;
    const confirmed = scheduleFromPicker(scheduleToPicker(picked))!;
    expect(confirmed.toISOString()).toBe(pickup);
    expect(scheduleProblem(confirmed, now)).toBeNull();

    // A driver already there at 23:59 cannot start charging on the previous day.
    expect(waitStartsAt({
      is_scheduled: true, scheduled_at: confirmed.toISOString(), driver_arrived_at: '2027-01-01T03:59:00Z',
    })).toBe(pickup);
  });

  // TG-90 cross-review R1: 02:30 does not exist on a phone in Madrid on 2027-03-28 (its clock jumps
  // from 02:00 to 03:00), but it does in Cuba (UTC-4 that day). The phone's zone must not move it.
  it.each(['Europe/Madrid', 'America/Sao_Paulo', 'UTC'])("an hour the phone's clock skips (%s)", (zone) => {
    process.env.TZ = zone;
    const instant = '2027-03-28T06:30:00.000Z';
    expect(scheduleFromField('2027-03-28T02:30')!.toISOString()).toBe(instant);
    // Shown in the picker as 02:30 on the 28th, and read back as the same instant.
    const picker = scheduleToPicker(new Date(instant));
    expect(SCHEDULE_PICKER_TIME_ZONE).toBe('UTC');
    expect([picker.getUTCDate(), picker.getUTCHours(), picker.getUTCMinutes()]).toEqual([28, 2, 30]);
    expect(scheduleFromPicker(picker)!.toISOString()).toBe(instant);
    // Editing: the rider changes only the minutes (02:45), then only the day (the 29th, same hour).
    const minutes = new Date(picker); minutes.setUTCMinutes(45);
    expect(scheduleFromPicker(minutes)!.toISOString()).toBe('2027-03-28T06:45:00.000Z');
    const day = scheduleToPicker(scheduleFromPicker(minutes)!); day.setUTCDate(29);
    expect(scheduleFromPicker(day)!.toISOString()).toBe('2027-03-29T06:45:00.000Z');
    // And each round trip keeps the hour.
    expect(scheduleToField(scheduleFromPicker(scheduleToPicker(new Date(instant)))!)).toBe('2027-03-28T02:30');
  });

  // TG-90: Android's calendar chooses only the day, in the phone's zone.
  it.each(['America/Havana', 'UTC', 'Europe/Madrid', 'Pacific/Auckland'])("the calendar gets Cuba's day at noon of the phone, and keeps the hour (%s)", (zone) => {
    process.env.TZ = zone;
    const at = scheduleFromField('2027-03-27T02:30')!;
    const shown = scheduleDayToCalendar(at);
    expect([shown.getFullYear(), shown.getMonth() + 1, shown.getDate(), shown.getHours()]).toEqual([2027, 3, 27, 12]);
    // The 28th at 02:30: an hour a phone in Madrid does not have that day.
    expect(scheduleToField(scheduleWithDay(at, new Date(2027, 2, 28, 12))!)).toBe('2027-03-28T02:30');
    expect(scheduleWithDay(at, new Date(Number.NaN))).toBeNull();
  });

  it('an empty or impossible date is no date', () => {
    expect(scheduleFromField('')).toBeNull();
    expect(scheduleFromField('2026-02-30T10:00')).toBeNull();
    for (const format of [formatScheduledAt, formatScheduledDay, formatScheduledHour]) expect(format('nope')).toBe('');
  });
});

describe('isWaitingForItsTime', () => {
  const ride = { status: 'searching', is_scheduled: true, scheduled_notified: false };
  it('until the server opens the search', () => {
    expect(isWaitingForItsTime(ride)).toBe(true);
    expect(isWaitingForItsTime({ ...ride, scheduled_notified: true })).toBe(false);
    expect(isWaitingForItsTime({ ...ride, status: 'canceled' })).toBe(false);
    expect(isWaitingForItsTime({ ...ride, is_scheduled: false })).toBe(false);
  });

  it('and then it is live, until it ends', () => {
    expect(isScheduledRideLive(ride)).toBe(false);
    expect(isScheduledRideLive({ ...ride, scheduled_notified: true })).toBe(true);
    // Support can give it to a driver.
    expect(isScheduledRideLive({ ...ride, status: 'accepted' })).toBe(true);
    for (const status of ['canceled', 'completed', 'disputed']) {
      expect(isScheduledRideLive({ ...ride, status, scheduled_notified: true })).toBe(false);
    }
    expect(isScheduledRideLive({ status: 'accepted', is_scheduled: false })).toBe(false);
  });

  it('an open detail reads it again from 4 hours before, the earliest support may take it', () => {
    const inMinutes = (m: number) => ({ ...ride, scheduled_at: at(m * MIN).toISOString() });
    // Support may take it from scheduled_support_early_min (120) before a search that opens up to 120 early.
    expect(scheduledRideMayMove(inMinutes(230), NOW)).toBe(true);
    expect(scheduledRideMayMove(inMinutes(260), NOW)).toBe(false);
    expect(scheduledRideMayMove(inMinutes(120), NOW)).toBe(true);
    expect(scheduledRideMayMove(inMinutes(-5), NOW)).toBe(true);
    expect(scheduledRideMayMove({ ...inMinutes(260), status: 'accepted' }, NOW)).toBe(true);
    expect(scheduledRideMayMove({ ...inMinutes(-5), status: 'canceled' }, NOW)).toBe(false);
  });
});

describe('when the rider starts to wait (00740)', () => {
  const hour = '2026-12-10T15:30:00Z';
  it('a driver early for a scheduled ride: from the agreed hour', () => {
    expect(waitStartsAt({ driver_arrived_at: '2026-12-10T15:12:00Z', is_scheduled: true, scheduled_at: hour })).toBe(hour);
  });
  it('a driver after the hour, or a ride asked for now: from the arrival', () => {
    expect(waitStartsAt({ driver_arrived_at: '2026-12-10T15:41:00Z', is_scheduled: true, scheduled_at: hour })).toBe('2026-12-10T15:41:00Z');
    expect(waitStartsAt({ driver_arrived_at: '2026-12-10T15:12:00Z', is_scheduled: false, scheduled_at: hour })).toBe('2026-12-10T15:12:00Z');
    expect(waitStartsAt({ driver_arrived_at: '2026-12-10T15:12:00Z', is_scheduled: true, scheduled_at: null })).toBe('2026-12-10T15:12:00Z');
  });
  it('without a valid arrival there is no wait; a broken hour falls back to the arrival', () => {
    expect(waitStartsAt({ driver_arrived_at: null, is_scheduled: true, scheduled_at: hour })).toBeNull();
    expect(waitStartsAt({ driver_arrived_at: 'not a date', is_scheduled: true, scheduled_at: hour })).toBeNull();
    expect(waitStartsAt({ driver_arrived_at: '2026-12-10T15:12:00Z', is_scheduled: true, scheduled_at: 'not a date' })).toBe('2026-12-10T15:12:00Z');
  });
});
