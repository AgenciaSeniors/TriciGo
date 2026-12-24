// ============================================================
// TG-120: /notifications wrote its dates in the BROWSER's language
// (toLocaleDateString(undefined, …)), and a CSS capitalize turned
// "domingo, 6 de diciembre" into "Domingo, 6 De Diciembre". The dates
// follow the page's language now, and only the first letter is a capital.
// ============================================================
import { describe, expect, it, vi } from 'vitest';
import { notificationDayLabel, notificationTimeLabel } from '../notificationDates';

const t = (key: string, options?: Record<string, unknown>) => (options?.count != null ? `${key}:${options.count}` : key);
const NOW = Date.parse('2026-12-18T15:00:00Z');
const OLD = '2026-12-06T15:00:00Z'; // a Sunday, 12 days before NOW

describe('notification dates (TG-120)', () => {
  it('a day header is in the page language, with one capital', () => {
    expect(notificationDayLabel(OLD, t, 'es', NOW)).toBe('Domingo, 6 de diciembre');
    expect(notificationDayLabel(OLD, t, 'en', NOW)).toBe('Sunday, December 6');
    expect(notificationDayLabel(OLD, t, 'pt', NOW)).toBe('Domingo, 6 de dezembro');
  });

  it('today and yesterday keep their texts', () => {
    expect(notificationDayLabel('2026-12-18T14:00:00Z', t, 'es', NOW)).toBe('web:notifications.date_today');
    expect(notificationDayLabel('2026-12-17T14:00:00Z', t, 'es', NOW)).toBe('web:notifications.date_yesterday');
  });

  it('an old notification time is in the page language', () => {
    expect(notificationTimeLabel(OLD, t, 'es', NOW)).toBe('6 dic');
    expect(notificationTimeLabel(OLD, t, 'en', NOW)).toBe('Dec 6');
    expect(notificationTimeLabel('2026-12-18T14:30:00Z', t, 'es', NOW)).toBe('web:notifications.time_mins_ago:30');
  });
});

// 24 hours before 00:30 of the day after a change of hour is 23:30 of two days before.
it.each([
  ['the clock goes forward', '2026-03-08T18:00:00Z', '2026-03-09T04:30:00Z'],
  ['the clock goes back', '2027-11-07T18:00:00Z', '2027-11-08T05:30:00Z'],
])('yesterday is the day before in the calendar, also when %s', (_, notice, now) => {
  expect(notificationDayLabel(notice, t, 'es', Date.parse(now))).toBe('web:notifications.date_yesterday');
});

// A browser that does not have a format falls back to its own: en-CA came back as «1/1/2027» and the page broke.
it('today and yesterday do not depend on how the browser writes a date', () => {
  const real = Date.prototype.toLocaleDateString;
  const spy = vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, _lang, options) {
    return real.call(this, 'en-US', options);
  });
  try {
    const now = Date.parse('2027-01-01T04:00:00Z'); // midnight of the new year in Havana
    expect(notificationDayLabel('2027-01-01T03:59:59Z', t, 'es', now)).toBe('web:notifications.date_yesterday');
    expect(notificationDayLabel('2027-01-01T04:00:00Z', t, 'es', now)).toBe('web:notifications.date_today');
  } finally {
    spy.mockRestore();
  }
});

describe('the /notifications page uses these helpers (TG-120)', () => {
  it('never formats a date in the browser language nor capitalizes every word', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(resolve(__dirname, '../../app/notifications/page.tsx'), 'utf8');
    expect(src).not.toMatch(/toLocaleDateString\(\s*undefined/);
    expect(src).not.toMatch(/textTransform:\s*'capitalize'/);
    expect(src).toContain('notificationDayLabel(');
    expect(src).toContain('notificationTimeLabel(');
  });
});
