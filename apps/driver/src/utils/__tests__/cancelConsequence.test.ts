// TG-64 (00726): the sentences around a driver's cancellation.
import { describe, expect, it } from 'vitest';
import type { DriverCancellationPreview } from '@tricigo/types';
import {
  cancelConsequence, cancelNoteRequired, canSendCancellation, pauseDuration, pauseToast,
} from '../cancelConsequence';

// Returns the default text with its {{placeholders}} filled, like i18next with no translation.
const t = (_key: string, o?: Record<string, unknown>) =>
  String(o?.defaultValue ?? '').replace(/\{\{(\w+)\}\}/g, (_, k) => String(o?.[k] ?? ''));
const hhmm = (iso: string) => iso.slice(11, 16);

const preview = (over: Partial<DriverCancellationPreview>): DriverCancellationPreview => ({
  kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: '2026-12-05T16:15:00Z',
  grace_seconds: 120, window_days: 7, ...over,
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
