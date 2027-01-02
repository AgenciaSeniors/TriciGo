// ============================================================
// What the driver reads before and after cancelling a ride (00726, TG-64).
//
// The server decides (preview_driver_cancellation, cancel_ride); these only turn its answer into
// a sentence. A preview that could not be read gives no sentence at all: saying "nothing happens"
// without knowing would be a promise the server may not keep.
// ============================================================

import {
  DRIVER_CANCEL_NOTE_MAX,
  DRIVER_CANCEL_NOTE_REQUIRED,
  type CancellationReasonCode,
  type DriverCancellationExpectation,
  type DriverCancellationPreview,
} from '@tricigo/types';

type T = (key: string, options?: Record<string, unknown>) => string;

/** "15 minutos", "1 hora", "24 horas". */
export function pauseDuration(minutes: number, t: T): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1
      ? t('driver:trip.pause_one_hour', { defaultValue: '1 hora' })
      : t('driver:trip.pause_hours', { count: hours, defaultValue: '{{count}} horas' });
  }
  return t('driver:trip.pause_minutes', { count: minutes, defaultValue: '{{count}} minutos' });
}

/**
 * The line under the reason: what cancelling now does. `formatTime` turns the pause's end into
 * "HH:mm" in Cuba. Null when the preview is unknown.
 */
export function cancelConsequence(
  preview: DriverCancellationPreview | null,
  t: T,
  formatTime: (iso: string) => string,
): string | null {
  if (!preview) return null;
  switch (preview.kind) {
    case 'grace':
      return t('driver:trip.cancel_effect_grace', {
        defaultValue: 'No cuenta: aceptaste hace muy poco. Si vuelves a cancelar rápido esta semana, sí contará.',
      });
    case 'exempt_reason':
      return t('driver:trip.cancel_effect_exempt', {
        defaultValue: 'Este motivo no te quita ofertas. Si lo usas seguido, el equipo de TriciGo lo revisa.',
      });
    case 'no_show_verified':
      return t('driver:trip.cancel_effect_no_show', {
        defaultValue: 'No cuenta: esperaste al pasajero en el punto de recogida.',
      });
    case 'trip_done':
      return t('driver:trip.cancel_effect_trip_done', {
        defaultValue: 'Parece que ya hiciste el viaje. El equipo de TriciGo va a revisar esta cancelación.',
      });
    default:
      if (preview.pause_minutes > 0) {
        const duration = pauseDuration(preview.pause_minutes, t);
        return preview.pause_until
          ? t('driver:trip.cancel_effect_pause_until', {
            duration,
            time: formatTime(preview.pause_until),
            defaultValue: 'Si cancelas, no recibirás ofertas durante {{duration}}, hasta las {{time}}.',
          })
          : t('driver:trip.cancel_effect_pause', {
            duration,
            defaultValue: 'Si cancelas, no recibirás ofertas durante {{duration}}.',
          });
      }
      return t('driver:trip.cancel_effect_counted', {
        defaultValue: 'Esta cancelación queda en tu historial.',
      });
  }
}

/** Minutes at the pickup before the trip screen offers "Pasajero no aparece" (the server waits 300 s too). */
export const NO_SHOW_WAIT_MINUTES = 5;

/**
 * Whether the trip screen shows the no-show button. `waitStartedAt` is when the wait starts as the
 * server counts it (waitStartsAt, 00740): the arrival, or the agreed hour of a scheduled ride the
 * driver reached early. `serverNow` is the server's clock (serverNowMs): the times are the server's,
 * and a phone that runs an hour ahead would show the button at once, for a no-show the server does
 * not take yet.
 */
export function noShowButtonVisible(status: string, waitStartedAt: string | null | undefined, serverNow: number): boolean {
  if (status !== 'arrived_at_pickup' || !waitStartedAt) return false;
  const at = Date.parse(waitStartedAt);
  return Number.isFinite(at) && serverNow - at >= NO_SHOW_WAIT_MINUTES * 60_000;
}

/** Whether this reason needs the text. */
export function cancelNoteRequired(reason: CancellationReasonCode | null): boolean {
  return !!reason && DRIVER_CANCEL_NOTE_REQUIRED.includes(reason);
}

/** Whether the sheet can send: a reason, and the text when it is required, within the limit. */
export function canSendCancellation(reason: CancellationReasonCode | null, note: string): boolean {
  if (!reason) return false;
  const text = note.trim();
  if (text.length > DRIVER_CANCEL_NOTE_MAX) return false;
  return !cancelNoteRequired(reason) || text.length > 0;
}

/**
 * What "Cancelar viaje" sends along with the reason: the consequence the sheet showed. The server
 * compares it with the verdict it would apply now, by its own clock, and cancels nothing when they
 * differ (verdict_changed). Null when the sheet showed no consequence (unknown verdict).
 */
export function cancelExpectation(preview: DriverCancellationPreview | null): DriverCancellationExpectation | null {
  return preview ? { kind: preview.kind, pause_minutes: preview.pause_minutes } : null;
}

/**
 * How a driver's cancellation ended, for the sheet: 'verdict_changed' keeps it open (the server
 * refused the consequence it showed; it asks again), anything else closes it.
 */
export type DriverCancelOutcome = 'cancelled' | 'already_closed' | 'verdict_changed' | 'failed';

/** The outcome of a cancellation that threw. */
export function cancelErrorOutcome(err: unknown): Exclude<DriverCancelOutcome, 'cancelled'> {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (code === 'RIDE_ALREADY_CLOSED') return 'already_closed';
  if (code === 'DRIVER_CANCEL_VERDICT_CHANGED') return 'verdict_changed';
  return 'failed';
}

/** The toast after a cancellation that started a pause, or null when it did not. */
export function pauseToast(
  pauseUntil: string | null | undefined,
  pauseMinutes: number,
  t: T,
  formatTime: (iso: string) => string,
): string | null {
  if (!pauseUntil || pauseMinutes <= 0) return null;
  return t('driver:trip.cancel_paused_toast', {
    time: formatTime(pauseUntil),
    defaultValue: 'No recibirás ofertas hasta las {{time}}.',
  });
}
