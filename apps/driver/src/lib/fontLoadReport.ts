// ============================================================
// TriciGo Driver — tell Sentry when the fonts were too slow (TG-104)
// ============================================================
// useFontGate opens the app with the system font when the fonts take longer
// than FONT_LOAD_TIMEOUT_MS. Without this, nobody learns that it happens: the
// driver only sees plainer text. Here that start becomes data, without
// flooding Sentry on phones where it happens at every cold start:
//
//   - A breadcrumb at once, and another when the fonts settle. Breadcrumbs
//     cost nothing and travel with any later event of the session (a crash,
//     a captured error), so its context says the fonts were late.
//   - One event per app start at most, sent when the fonts settle or, if they
//     never do, FONT_REPORT_GIVE_UP_MS after the start: one event carries the
//     final load time, instead of one at the timeout and another later.
//   - At most one event per phone per day. The next one says how many slow
//     starts were not reported in between, so the cap loses no count.
//
// No personal data: the event carries the platform, the outcome and times.
// The device model and the release arrive in Sentry's own event context; the
// app sets no Sentry user. A font's load error goes to Sentry separately
// (captureException in appFonts.ts), with only font names and asset sources.
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Sentry } from '@/lib/sentry';
import { FONT_LOAD_TIMEOUT_MS, type FontGateOutcome } from '@/hooks/useFontGate';

/** Past this, counted from the start, the event goes out saying the fonts are still loading. */
export const FONT_REPORT_GIVE_UP_MS = 30_000;

/** What this phone reported last: the UTC day, and the slow starts left out since. */
export const FONT_REPORT_STORAGE_KEY = '@tricigo/font_slow_report';

export const FONT_SLOW_MESSAGE = `fonts not loaded after ${FONT_LOAD_TIMEOUT_MS / 1000} s`;

export type FontReportOutcome = FontGateOutcome | 'pending';

interface StoredReport {
  day: string;
  skipped: number;
}

export interface FontReportDecision {
  send: boolean;
  /** Slow starts not reported since the last event; null when the storage could not be read. */
  skipped: number | null;
  /** What to store now. */
  next: StoredReport;
}

function parseStored(raw: string | null): StoredReport | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredReport> | null;
    if (!value || typeof value.day !== 'string') return null;
    const skipped =
      typeof value.skipped === 'number' && Number.isFinite(value.skipped) && value.skipped >= 0
        ? Math.floor(value.skipped)
        : 0;
    return { day: value.day, skipped };
  } catch {
    return null;
  }
}

/**
 * One event per phone per UTC day. `stored` is what the storage holds
 * (undefined when it could not be read: then the event goes out, since a
 * broken storage is rare and losing the report is worse).
 */
export function decideFontReport(stored: string | null | undefined, today: string): FontReportDecision {
  if (stored === undefined) return { send: true, skipped: null, next: { day: today, skipped: 0 } };
  const last = parseStored(stored);
  if (last && last.day === today) {
    return { send: false, skipped: last.skipped, next: { day: today, skipped: last.skipped + 1 } };
  }
  return { send: true, skipped: last?.skipped ?? 0, next: { day: today, skipped: 0 } };
}

/** A coarse bucket of the load time, as a tag: Sentry counts tag values, not extras. */
export function fontWaitBucket(outcome: FontReportOutcome, elapsedMs: number | null): string {
  if (outcome === 'pending' || elapsedMs == null) return '30s+';
  const s = elapsedMs / 1000;
  if (s < 5) return '3-5s';
  if (s < 10) return '5-10s';
  if (s < 30) return '10-30s';
  return '30s+'; // the give-up timer was held back (Android pauses timers in the background)
}

// Per app start (per JavaScript run): an OTA reload starts again.
let phase: 'idle' | 'waiting' | 'done' = 'idle';
let openedAfterMs = 0;
let giveUpTimer: ReturnType<typeof setTimeout> | null = null;

const round = (ms: number) => Math.round(ms);

async function send(outcome: FontReportOutcome, settledAfterMs: number | null): Promise<void> {
  let stored: string | null | undefined;
  try {
    stored = await AsyncStorage.getItem(FONT_REPORT_STORAGE_KEY);
  } catch {
    stored = undefined;
  }
  const decision = decideFontReport(stored, new Date().toISOString().slice(0, 10));
  try {
    await AsyncStorage.setItem(FONT_REPORT_STORAGE_KEY, JSON.stringify(decision.next));
  } catch {
    /* the next start reports again: fine */
  }
  if (!decision.send) return;
  Sentry.captureMessage(FONT_SLOW_MESSAGE, {
    level: 'warning',
    // One issue whatever the outcome or the time.
    fingerprint: ['fonts-slow-start'],
    tags: {
      font_outcome: outcome,
      font_wait: fontWaitBucket(outcome, settledAfterMs),
      app_platform: Platform.OS,
    },
    extra: {
      opened_after_ms: round(openedAfterMs),
      settled_after_ms: settledAfterMs == null ? null : round(settledAfterMs),
      slow_starts_not_reported: decision.skipped,
    },
  });
}

function finish(outcome: FontReportOutcome, settledAfterMs: number | null): void {
  phase = 'done';
  if (giveUpTimer) clearTimeout(giveUpTimer);
  giveUpTimer = null;
  send(outcome, settledAfterMs).catch(() => {
    /* reporting never breaks the app */
  });
}

/** useFontGate's onTimeout: the app opened with the system font. */
export function reportFontsTimedOut(elapsedMs: number): void {
  if (phase !== 'idle') return;
  phase = 'waiting';
  openedAfterMs = elapsedMs;
  Sentry.addBreadcrumb({
    category: 'fonts',
    level: 'warning',
    message: `${FONT_SLOW_MESSAGE}: the app opened with the system font`,
    data: { app_platform: Platform.OS, opened_after_ms: round(elapsedMs) },
  });
  giveUpTimer = setTimeout(() => finish('pending', null), Math.max(0, FONT_REPORT_GIVE_UP_MS - elapsedMs));
}

/** useFontGate's onLateSettle: the fonts loaded, or one failed, after the app opened. */
export function reportFontsSettledLate(outcome: FontGateOutcome, elapsedMs: number): void {
  if (phase === 'idle') return;
  Sentry.addBreadcrumb({
    category: 'fonts',
    level: 'info',
    message: outcome === 'loaded' ? 'fonts loaded late' : 'a font failed late',
    data: { settled_after_ms: round(elapsedMs) },
  });
  if (phase !== 'waiting') return; // the give-up event already went out
  finish(outcome, elapsedMs);
}

export function resetFontLoadReportForTests(): void {
  phase = 'idle';
  openedAfterMs = 0;
  if (giveUpTimer) clearTimeout(giveUpTimer);
  giveUpTimer = null;
}
