// TG-102: the driver inbox said "5m", "3h", "11d" ("Ahora" in every language: the keys
// were in no locale file), and grouped "Hoy" / "Ayer" by the phone's calendar day.
// The phone is set to a zone ahead of Cuba (Tokyo) and one behind it (Los Angeles),
// and the times sit around midnight in Cuba, where the phone's day is another one.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { i18n } from '@tricigo/i18n';
import { bootI18n } from '../../lib/i18nStartup';
import { notificationDayGroup, notificationTimeAgo } from '../notificationTime';

const originalTz = process.env.TZ;

beforeAll(() => {
  bootI18n();
});

afterEach(() => {
  vi.useRealTimers();
  resetServerClock();
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

// Cuba is at UTC−4 until November 2027 (cubaTimeZone).
const CUBA_DEC9_2330 = new Date('2026-12-10T03:30:00Z'); // Tokyo: 10 Dec 12:30
const CUBA_DEC10_0010 = new Date('2026-12-10T04:10:00Z'); // Los Angeles: 9 Dec 20:10

const PHONE_ZONES = ['Asia/Tokyo', 'America/Los_Angeles'];

describe.each(PHONE_ZONES)('day headers with the phone in %s', (zone) => {
  it('follow the Cuba calendar day, not the phone’s', () => {
    setDeviceTimeZone(zone);
    // 9 Dec 10:00 in Cuba is 9 Dec 23:00 in Tokyo: the old code put it under "Ayer".
    expect(notificationDayGroup('2026-12-09T14:00:00Z', CUBA_DEC9_2330)).toBe('today');
    expect(notificationDayGroup('2026-12-09T04:00:00Z', CUBA_DEC9_2330)).toBe('today'); // 9 Dec 00:00
    expect(notificationDayGroup('2026-12-09T03:59:00Z', CUBA_DEC9_2330)).toBe('yesterday'); // 8 Dec 23:59
    expect(notificationDayGroup('2026-12-08T04:00:00Z', CUBA_DEC9_2330)).toBe('yesterday'); // 8 Dec 00:00
    expect(notificationDayGroup('2026-12-08T03:59:00Z', CUBA_DEC9_2330)).toBe('older'); // 7 Dec 23:59

    // 9 Dec 23:50 in Cuba is 9 Dec 19:50 in Los Angeles, the phone's today: it is yesterday in Cuba.
    expect(notificationDayGroup('2026-12-10T03:50:00Z', CUBA_DEC10_0010)).toBe('yesterday');
    expect(notificationDayGroup('2026-12-10T04:05:00Z', CUBA_DEC10_0010)).toBe('today'); // 10 Dec 00:05
  });

  it('count across the end of the year in Cuba', () => {
    setDeviceTimeZone(zone);
    const cubaJan1_0010 = new Date('2027-01-01T04:10:00Z');
    expect(notificationDayGroup('2027-01-01T03:55:00Z', cubaJan1_0010)).toBe('yesterday'); // 31 Dec 23:55
    expect(notificationDayGroup('2026-12-31T03:55:00Z', cubaJan1_0010)).toBe('older'); // 30 Dec 23:55
  });
});

describe('day headers', () => {
  it('put a time ahead of the phone’s clock under today', () => {
    expect(notificationDayGroup('2026-12-10T05:00:00Z', CUBA_DEC9_2330)).toBe('today');
  });

  it('follow Cuba after the summer-time extension ends (UTC−5)', () => {
    setDeviceTimeZone('Asia/Tokyo');
    const cubaDec10_0010 = new Date('2027-12-10T05:10:00Z'); // UTC−5 in December 2027
    expect(notificationDayGroup('2027-12-10T04:50:00Z', cubaDec10_0010)).toBe('yesterday'); // 9 Dec 23:50
    expect(notificationDayGroup('2027-12-10T05:05:00Z', cubaDec10_0010)).toBe('today'); // 10 Dec 00:05
  });
});

describe.each(PHONE_ZONES)('how old a notification is, with the phone in %s', (zone) => {
  const es = () => i18n.getFixedT('es', 'driver');

  it('reads like getRelativeTime, with a space between number and unit', () => {
    setDeviceTimeZone(zone);
    const t = es();
    expect(notificationTimeAgo('2026-12-10T03:29:30Z', t, CUBA_DEC9_2330)).toBe('ahora');
    expect(notificationTimeAgo('2026-12-10T03:25:00Z', t, CUBA_DEC9_2330)).toBe('hace 5 min');
    expect(notificationTimeAgo('2026-12-10T02:31:00Z', t, CUBA_DEC9_2330)).toBe('hace 59 min');
    expect(notificationTimeAgo('2026-12-09T14:00:00Z', t, CUBA_DEC9_2330)).toBe('hace 13 h');
    // 8 Dec 22:00 in Cuba, 25.5 h before.
    expect(notificationTimeAgo('2026-12-09T02:00:00Z', t, CUBA_DEC9_2330)).toBe('ayer');
    // 28 Nov 12:00 in Cuba: the ticket's "hace 11d".
    expect(notificationTimeAgo('2026-11-28T16:00:00Z', t, CUBA_DEC9_2330)).toBe('hace 11 días');
  });

  it('agrees with the day header around midnight in Cuba', () => {
    setDeviceTimeZone(zone);
    const t = es();
    // 9 Dec 23:50, seen at 10 Dec 00:10: under "Ayer", 20 minutes ago.
    expect(notificationTimeAgo('2026-12-10T03:50:00Z', t, CUBA_DEC10_0010)).toBe('hace 20 min');
    // 8 Dec 23:50, seen at 10 Dec 00:10 (24 h 20 min): under "Anteriores", so not "ayer".
    expect(notificationDayGroup('2026-12-09T03:50:00Z', CUBA_DEC10_0010)).toBe('older');
    expect(notificationTimeAgo('2026-12-09T03:50:00Z', t, CUBA_DEC10_0010)).toBe('hace 1 día');
    // 9 Dec 00:15, seen at 10 Dec 00:10 (23 h 55 min): under "Ayer".
    expect(notificationTimeAgo('2026-12-09T04:15:00Z', t, CUBA_DEC10_0010)).toBe('hace 23 h');
  });
});

describe('how old a notification is', () => {
  it('is in the app’s language: Spanish, English and Portuguese', () => {
    const cases: Array<[string, string]> = [
      ['2026-12-10T03:29:30Z', 'now|ahora|agora'],
      ['2026-12-10T03:25:00Z', '5 min ago|hace 5 min|há 5 min'],
      ['2026-12-09T14:00:00Z', '13 h ago|hace 13 h|há 13 h'],
      ['2026-12-09T02:00:00Z', 'yesterday|ayer|ontem'],
      ['2026-12-08T03:30:00Z', '2 days ago|hace 2 días|há 2 dias'],
      ['2026-11-28T16:00:00Z', '11 days ago|hace 11 días|há 11 dias'],
    ];
    for (const [createdAt, expected] of cases) {
      const [en, es, pt] = expected.split('|');
      expect(notificationTimeAgo(createdAt, i18n.getFixedT('en', 'driver'), CUBA_DEC9_2330)).toBe(en);
      expect(notificationTimeAgo(createdAt, i18n.getFixedT('es', 'driver'), CUBA_DEC9_2330)).toBe(es);
      expect(notificationTimeAgo(createdAt, i18n.getFixedT('pt', 'driver'), CUBA_DEC9_2330)).toBe(pt);
    }
  });

  it('counts the days that passed, not the midnights', () => {
    const now = new Date('2026-12-10T04:01:00Z'); // 10 Dec 00:01 in Cuba
    const cases: Array<[string, string]> = [
      // 29 Nov 23:59 in Cuba: 10 days and 2 minutes, across 11 midnights.
      ['2026-11-30T03:59:00Z', '10 days ago|hace 10 días|há 10 dias'],
      // 8 Dec 23:59 in Cuba: 24 h 2 min, across two midnights.
      ['2026-12-09T03:59:00Z', '1 day ago|hace 1 día|há 1 dia'],
    ];
    for (const [createdAt, expected] of cases) {
      const [en, es, pt] = expected.split('|');
      expect(notificationDayGroup(createdAt, now)).toBe('older');
      expect(notificationTimeAgo(createdAt, i18n.getFixedT('en', 'driver'), now)).toBe(en);
      expect(notificationTimeAgo(createdAt, i18n.getFixedT('es', 'driver'), now)).toBe(es);
      expect(notificationTimeAgo(createdAt, i18n.getFixedT('pt', 'driver'), now)).toBe(pt);
    }
  });

  it('says "ahora" for a time ahead of the phone’s clock, and nothing for an unreadable one', () => {
    const t = i18n.getFixedT('es', 'driver');
    expect(notificationTimeAgo('2026-12-10T04:30:00Z', t, CUBA_DEC9_2330)).toBe('ahora');
    expect(notificationTimeAgo('not a date', t, CUBA_DEC9_2330)).toBe('');
    expect(notificationDayGroup('not a date', CUBA_DEC9_2330)).toBe('older');
  });

  it('keeps hours on the 25-hour day when Cuba leaves summer time', () => {
    setDeviceTimeZone('Asia/Tokyo');
    const t = i18n.getFixedT('es', 'driver');
    // 7 Nov 2027: Cuba goes back from UTC−4 to UTC−5 at 01:00 (05:00 UTC), a 25-hour day.
    // 00:10 (04:10 UTC) to 23:30 (04:30 UTC on the 8th) is 24 h 20 min, the same Cuba day.
    const cubaNov7_2330 = new Date('2027-11-08T04:30:00Z');
    expect(notificationDayGroup('2027-11-07T04:10:00Z', cubaNov7_2330)).toBe('today');
    expect(notificationTimeAgo('2027-11-07T04:10:00Z', t, cubaNov7_2330)).toBe('hace 24 h');
  });
});

// Many phones in Cuba were set an hour ahead by hand on 2026-11-01 (CLAUDE.md): the clock
// looks right, but its UTC is an hour early. With no `now` passed, the inbox reads the
// server's clock (serverNowMs), learned from the Date header of every Supabase response.
describe('phone clock an hour ahead of the server', () => {
  it('keeps a five-minute-old notification under today, five minutes old', () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T04:30:00Z'), toFake: ['Date'] }); // the phone
    noteServerDate('Thu, 10 Dec 2026 03:30:00 GMT'); // the server: 9 Dec 23:30 in Cuba
    const t = i18n.getFixedT('es', 'driver');

    expect(notificationDayGroup('2026-12-10T03:25:00Z')).toBe('today');
    expect(notificationTimeAgo('2026-12-10T03:25:00Z', t)).toBe('hace 5 min');
  });
});
