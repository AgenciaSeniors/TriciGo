// TG-64 (00726): the sentences around a driver's cancellation.
import { describe, expect, it } from 'vitest';
import type { DriverCancellationPreview } from '@tricigo/types';
import {
  cancelConsequence, cancelErrorOutcome, cancelExpectation, cancelNoteRequired, canSendCancellation, noShowButtonVisible,
  pauseDuration, pauseToast,
} from '../cancelConsequence';
import { waitStartsAt } from '@tricigo/utils';

// Returns the default text with its {{placeholders}} filled, like i18next with no translation.
const t = (_key: string, o?: Record<string, unknown>) =>
  String(o?.defaultValue ?? '').replace(/\{\{(\w+)\}\}/g, (_, k) => String(o?.[k] ?? ''));
const hhmm = (iso: string) => iso.slice(11, 16);

const preview = (over: Partial<DriverCancellationPreview>): DriverCancellationPreview => ({
  kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
  grace_seconds: 120, window_days: 7, changes_at: null, changes_in_ms: null, ...over,
});

describe('noShowButtonVisible', () => {
  const arrived = '2026-12-05T16:00:00Z';
  const at = (mmss: string) => Date.parse(`2026-12-05T16:${mmss}Z`);
  it('shows after 5 minutes at the pickup, by the clock it is given', () => {
    expect(noShowButtonVisible('arrived_at_pickup', arrived, at('04:59'))).toBe(false);
    expect(noShowButtonVisible('arrived_at_pickup', arrived, at('05:00'))).toBe(true);
  });
  it('a scheduled ride the driver reached early: 5 minutes after the agreed hour (00740)', () => {
    const start = waitStartsAt({ driver_arrived_at: arrived, is_scheduled: true, scheduled_at: '2026-12-05T16:20:00Z' });
    expect(noShowButtonVisible('arrived_at_pickup', start, at('09:00'))).toBe(false);
    expect(noShowButtonVisible('arrived_at_pickup', start, at('24:59'))).toBe(false);
    expect(noShowButtonVisible('arrived_at_pickup', start, at('25:00'))).toBe(true);
  });
  it('never before arriving or without an arrival time', () => {
    expect(noShowButtonVisible('driver_en_route', arrived, at('10:00'))).toBe(false);
    expect(noShowButtonVisible('arrived_at_pickup', null, at('10:00'))).toBe(false);
    expect(noShowButtonVisible('arrived_at_pickup', 'not a date', at('10:00'))).toBe(false);
  });
});

describe('pauseDuration', () => {
  it('says minutes, one hour or hours', () => {
    expect(pauseDuration(15, t)).toBe('15 minutos');
    expect(pauseDuration(60, t)).toBe('1 hora');
    expect(pauseDuration(1440, t)).toBe('24 horas');
    expect(pauseDuration(90, t)).toBe('90 minutos');
  });
});

describe('cancelConsequence', () => {
  it('says how long and until when for a counted one', () => {
    expect(cancelConsequence(preview({}), t, hhmm))
      .toBe('Si cancelas, no recibirás ofertas durante 15 minutos, hasta las 16:15.');
    expect(cancelConsequence(preview({ kind: 'quick_repeat', strike: 2, pause_minutes: 60, pause_until: null }), t, hhmm))
      .toBe('Si cancelas, no recibirás ofertas durante 1 hora.');
  });

  it('a counted one with the pause switched off only says it is recorded', () => {
    expect(cancelConsequence(preview({ pause_minutes: 0, pause_until: null }), t, hhmm))
      .toBe('Esta cancelación queda en tu historial.');
  });

  it('explains the ones that do not count', () => {
    expect(cancelConsequence(preview({ kind: 'grace', counted: false, pause_minutes: 0 }), t, hhmm)).toMatch(/^No cuenta: aceptaste/);
    expect(cancelConsequence(preview({ kind: 'exempt_reason', counted: false, pause_minutes: 0 }), t, hhmm)).toMatch(/no te quita ofertas/);
    expect(cancelConsequence(preview({ kind: 'no_show_verified', counted: false, pause_minutes: 0 }), t, hhmm)).toMatch(/esperaste al pasajero/);
    expect(cancelConsequence(preview({ kind: 'trip_done', counted: false, pause_minutes: 0 }), t, hhmm)).toMatch(/va a revisar/);
  });

  it('says nothing when the preview is unknown', () => {
    expect(cancelConsequence(null, t, hhmm)).toBeNull();
  });
});

describe('the text', () => {
  it('is required only for "other"', () => {
    expect(cancelNoteRequired('other')).toBe(true);
    expect(cancelNoteRequired('too_far')).toBe(false);
    expect(cancelNoteRequired(null)).toBe(false);
  });

  it('decides when the sheet can send', () => {
    expect(canSendCancellation(null, '')).toBe(false);
    expect(canSendCancellation('too_far', '')).toBe(true);
    expect(canSendCancellation('other', '   ')).toBe(false);
    expect(canSendCancellation('other', 'se pinchó la goma')).toBe(true);
    expect(canSendCancellation('too_far', 'a'.repeat(301))).toBe(false);
  });
});

describe('pauseToast', () => {
  it('only when a pause started', () => {
    expect(pauseToast('2026-12-05T16:15:00Z', 15, t, hhmm)).toBe('No recibirás ofertas hasta las 16:15.');
    expect(pauseToast(null, 15, t, hhmm)).toBeNull();
    expect(pauseToast('2026-12-05T16:15:00Z', 0, t, hhmm)).toBeNull();
  });
});

describe('what the confirmation sends (the server checks it)', () => {
  it('is the kind and the pause minutes the sheet showed', () => {
    expect(cancelExpectation(preview({}))).toEqual({ kind: 'counted', pause_minutes: 15 });
    expect(cancelExpectation(preview({ kind: 'grace', counted: false, pause_minutes: 0, changes_in_ms: 30_000 })))
      .toEqual({ kind: 'grace', pause_minutes: 0 });
  });

  it('is nothing when the sheet showed nothing', () => {
    expect(cancelExpectation(null)).toBeNull();
  });
});

describe('cancelErrorOutcome', () => {
  it('tells a changed verdict and a closed ride from a failure', () => {
    expect(cancelErrorOutcome({ code: 'DRIVER_CANCEL_VERDICT_CHANGED' })).toBe('verdict_changed');
    expect(cancelErrorOutcome({ code: 'RIDE_ALREADY_CLOSED' })).toBe('already_closed');
    expect(cancelErrorOutcome({ code: 'DRIVER_CANCEL_NOTE_REQUIRED' })).toBe('failed');
    expect(cancelErrorOutcome(new Error('offline'))).toBe('failed');
    expect(cancelErrorOutcome(null)).toBe('failed');
  });
});
