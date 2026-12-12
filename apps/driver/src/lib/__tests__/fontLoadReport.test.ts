import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// TG-104: a slow font load opened the app with the system font and nobody
// learned it. The report is one Sentry warning per start, sent when the fonts
// settle (or give up), at most one per phone per day. React Native, storage
// and Sentry are mocked so only the reporting logic runs.
const h = vi.hoisted(() => ({
  platform: { OS: 'android' },
  store: new Map<string, string>(),
  readFails: false,
}));
const sentry = vi.hoisted(() => ({
  captureMessage: vi.fn(),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: h.platform }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => {
      if (h.readFails) throw new Error('storage unavailable');
      return h.store.get(k) ?? null;
    },
    setItem: async (k: string, v: string) => {
      h.store.set(k, v);
    },
  },
}));
vi.mock('@/lib/sentry', () => ({ Sentry: sentry }));

import {
  FONT_REPORT_GIVE_UP_MS,
  FONT_REPORT_STORAGE_KEY,
  FONT_SLOW_MESSAGE,
  decideFontReport,
  fontWaitBucket,
  reportFontsSettledLate,
  reportFontsTimedOut,
  resetFontLoadReportForTests,
} from '../fontLoadReport';

/** Lets the report's storage reads and writes finish. */
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}

function sentEvents() {
  return sentry.captureMessage.mock.calls as Array<
    [string, { level: string; fingerprint: string[]; tags: Record<string, string>; extra: Record<string, unknown> }]
  >;
}

describe('font load report (driver)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T15:00:00Z'));
    resetFontLoadReportForTests();
    sentry.captureMessage.mockReset();
    sentry.addBreadcrumb.mockReset();
    h.store.clear();
    h.readFails = false;
    h.platform.OS = 'android';
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends one warning with the final load time when the fonts load late', async () => {
    reportFontsTimedOut(3012);
    // A breadcrumb at once, for any event later in the session.
    expect(sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
    expect(sentry.addBreadcrumb.mock.calls[0]![0]).toMatchObject({
      category: 'fonts',
      level: 'warning',
      data: { app_platform: 'android', opened_after_ms: 3012 },
    });
    // Nothing is sent yet: the event waits for the final time.
    await settle();
    expect(sentry.captureMessage).not.toHaveBeenCalled();

    reportFontsSettledLate('loaded', 6400.4);
    await settle();
    expect(sentEvents()).toHaveLength(1);
    const [message, ctx] = sentEvents()[0]!;
    expect(message).toBe(FONT_SLOW_MESSAGE);
    expect(message).toBe('fonts not loaded after 3 s');
    expect(ctx.level).toBe('warning');
    expect(ctx.fingerprint).toEqual(['fonts-slow-start']);
    expect(ctx.tags).toEqual({ font_outcome: 'loaded', font_wait: '5-10s', app_platform: 'android' });
    expect(ctx.extra).toEqual({ opened_after_ms: 3012, settled_after_ms: 6400, slow_starts_not_reported: 0 });
    // Only platform, outcome and times: nothing that names the person or the phone.
    expect(Object.keys(ctx.extra).sort()).toEqual(['opened_after_ms', 'settled_after_ms', 'slow_starts_not_reported']);
    // The late load leaves a breadcrumb too.
    expect(sentry.addBreadcrumb).toHaveBeenCalledTimes(2);
  });

  it('gives up waiting at 30 s and says the fonts were still loading', async () => {
    h.platform.OS = 'ios';
    reportFontsTimedOut(3000);
    await vi.advanceTimersByTimeAsync(FONT_REPORT_GIVE_UP_MS - 3000 - 1);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(sentEvents()).toHaveLength(1);
    expect(sentEvents()[0]![1].tags).toEqual({ font_outcome: 'pending', font_wait: '30s+', app_platform: 'ios' });
    expect(sentEvents()[0]![1].extra.settled_after_ms).toBeNull();

    // A load after that adds a breadcrumb, not a second event.
    reportFontsSettledLate('loaded', 41_000);
    await settle();
    expect(sentEvents()).toHaveLength(1);
    expect(sentry.addBreadcrumb).toHaveBeenCalledTimes(2);
  });

  it('reports once per app start, however many times the gate times out', async () => {
    reportFontsTimedOut(3000);
    reportFontsTimedOut(3000); // a second gate mount in the same start
    reportFontsSettledLate('error', 4000);
    reportFontsSettledLate('loaded', 5000);
    await vi.advanceTimersByTimeAsync(FONT_REPORT_GIVE_UP_MS);
    expect(sentEvents()).toHaveLength(1);
    expect(sentEvents()[0]![1].tags.font_outcome).toBe('error');
    expect(sentry.addBreadcrumb.mock.calls.filter(([b]) => b.level === 'warning')).toHaveLength(1);
  });

  it('does nothing when the fonts were never late', async () => {
    reportFontsSettledLate('loaded', 800);
    await vi.advanceTimersByTimeAsync(FONT_REPORT_GIVE_UP_MS * 2);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
    expect(sentry.addBreadcrumb).not.toHaveBeenCalled();
  });

  it('sends one event per phone per day, and the next one counts the starts left out', async () => {
    // First slow start of the day: sent.
    reportFontsTimedOut(3000);
    reportFontsSettledLate('loaded', 4000);
    await settle();
    expect(sentEvents()).toHaveLength(1);

    // Two more slow starts the same day (new JavaScript runs): not sent, counted.
    for (let i = 0; i < 2; i++) {
      resetFontLoadReportForTests();
      reportFontsTimedOut(3000);
      reportFontsSettledLate('loaded', 4000);
      await settle();
    }
    expect(sentEvents()).toHaveLength(1);
    expect(JSON.parse(h.store.get(FONT_REPORT_STORAGE_KEY)!)).toEqual({ day: '2026-12-12', skipped: 2 });

    // Next day: sent, saying 2 slow starts were not reported.
    vi.setSystemTime(new Date('2026-12-13T09:00:00Z'));
    resetFontLoadReportForTests();
    reportFontsTimedOut(3000);
    reportFontsSettledLate('loaded', 12_000);
    await settle();
    expect(sentEvents()).toHaveLength(2);
    expect(sentEvents()[1]![1].extra.slow_starts_not_reported).toBe(2);
    expect(sentEvents()[1]![1].tags.font_wait).toBe('10-30s');
    expect(JSON.parse(h.store.get(FONT_REPORT_STORAGE_KEY)!)).toEqual({ day: '2026-12-13', skipped: 0 });
  });

  it('still reports when the storage cannot be read', async () => {
    h.readFails = true;
    reportFontsTimedOut(3000);
    reportFontsSettledLate('loaded', 3500);
    await settle();
    expect(sentEvents()).toHaveLength(1);
    expect(sentEvents()[0]![1].extra.slow_starts_not_reported).toBeNull();
  });
});

describe('decideFontReport', () => {
  it('sends the first time, and on a new day', () => {
    expect(decideFontReport(null, '2026-12-12')).toEqual({
      send: true,
      skipped: 0,
      next: { day: '2026-12-12', skipped: 0 },
    });
    expect(decideFontReport(JSON.stringify({ day: '2026-12-11', skipped: 4 }), '2026-12-12')).toEqual({
      send: true,
      skipped: 4,
      next: { day: '2026-12-12', skipped: 0 },
    });
  });

  it('holds back a second report the same day and counts it', () => {
    expect(decideFontReport(JSON.stringify({ day: '2026-12-12', skipped: 1 }), '2026-12-12')).toEqual({
      send: false,
      skipped: 1,
      next: { day: '2026-12-12', skipped: 2 },
    });
  });

  it('treats an unreadable value as no previous report', () => {
    for (const raw of ['not json', '[]', 'null', JSON.stringify({ skipped: 3 }), JSON.stringify({ day: 5 })]) {
      expect(decideFontReport(raw, '2026-12-12').send, raw).toBe(true);
    }
    expect(decideFontReport(JSON.stringify({ day: '2026-12-12', skipped: -3 }), '2026-12-12').next.skipped).toBe(1);
  });
});

describe('fontWaitBucket', () => {
  it('buckets the load time', () => {
    expect(fontWaitBucket('loaded', 3001)).toBe('3-5s');
    expect(fontWaitBucket('loaded', 5000)).toBe('5-10s');
    expect(fontWaitBucket('error', 9999)).toBe('5-10s');
    expect(fontWaitBucket('loaded', 10_000)).toBe('10-30s');
    expect(fontWaitBucket('loaded', 45_000)).toBe('30s+');
    expect(fontWaitBucket('pending', null)).toBe('30s+');
  });
});
