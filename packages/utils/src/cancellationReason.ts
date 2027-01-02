// ============================================================
// rides.cancellation_reason → a sentence a person can read (TG-98).
//
// The column holds three kinds of value:
//   - a code: the reason a passenger or driver picked (00486), one the server
//     writes when it cancels a ride by itself, or one an app sends to
//     cancel_ride for an automatic cancel;
//   - a sentence a person wrote: what an admin typed in the panel, or the
//     "Cancelado por el pasajero" the passenger app sends;
//   - nothing.
// Screens used to print the column as stored, so a passenger read
// "searching_abandoned". cancellationReasonText() turns a known code into its
// sentence, keeps a sentence a person wrote, and hides a code it does not know
// (a new one added on the server before the screens learn it).
// ============================================================

import type { CancellationReasonCode } from '@tricigo/types';

/** Codes the server writes when it cancels a ride by itself. */
export type ServerCancellationReason =
  /** cleanup_orphan_searching_rides (00269/00407): the passenger app stopped
   *  checking on the search for `searching_abandon_seconds`, or a scheduled
   *  ride was still without a driver that long after its time. */
  | 'searching_abandoned'
  /** cleanup_stale_active_rides (00282): a ride stuck in one step too long. */
  | 'stale_pre_pickup_auto_canceled'
  | 'stale_arrived_pickup_no_pickup'
  | 'stale_in_progress_auto_canceled'
  | 'stale_destination_not_completed'
  /** Dispatch timeouts from older migrations, still in old rows. */
  | 'no_drivers_available'
  | 'no_drivers_accepted'
  | 'search_timeout'
  | 'auto_canceled_no_drivers_after_5min'
  /** admin_cancel_ride (00485) when the admin typed no reason. */
  | 'admin_cancel'
  /** 00855: the person left the company that paid the ride, or the company was
   *  suspended, and the ride had no driver yet (TG-492). */
  | 'company_no_longer_pays'
  /** 00872: a shipment of a business. Nobody took it in business_search_minutes, or the shop canceled it. */
  | 'business_search_expired'
  | 'business_canceled'
  /** 00868: a scheduled price rise grants cancellation without a rating event. */
  | 'scheduled_price_rose';

/** Codes an app sends to cancel_ride. */
export type AppCancellationReason =
  /** Web /track "Cancelar viaje". */
  | 'rider_canceled'
  /** "Cambiar a Moto" after the Moto Deportiva pilot did not answer. */
  | 'moto_deportiva_fallback'
  /** A delivery whose package details could not be saved after the ride. */
  | 'delivery_details_failed';

/** Codes older app builds sent, still in rides of that time. */
export type LegacyCancellationReason =
  /** The driver's "El pasajero no apareció" button, March to July 2026 (now `no_show`, #768). */
  | 'passenger_no_show'
  /** The rider's cancel sheet, March to July 2026 (now a reason code, #768). */
  | 'user_canceled';

export type KnownCancellationReason =
  | CancellationReasonCode
  | ServerCancellationReason
  | AppCancellationReason
  | LegacyCancellationReason;

/**
 * The Spanish sentence for each known code: what the screens show when the
 * translation is missing (the admin panel loads only its own namespace). The
 * same sentences are `common:cancel_reason.<code>` in es/common.json, and a
 * test keeps the two equal. Worded without "tú" or "usted" so it reads right
 * for the passenger, the driver and the panel.
 */
export const CANCELLATION_REASON_TEXT: Record<KnownCancellationReason, string> = {
  changed_plans: 'Cambio de planes',
  driver_delay: 'El conductor se demoraba',
  wrong_price: 'El precio no era el esperado',
  other: 'Otro motivo',
  too_far: 'La recogida estaba muy lejos',
  accepted_by_mistake: 'El conductor aceptó por error',
  rider_asked: 'El pasajero pidió cancelar',
  cant_find_rider: 'El conductor no encontró al pasajero o la dirección',
  no_show: 'El pasajero no apareció',
  passenger_gone: 'El pasajero ya no estaba',
  breakdown: 'Avería del vehículo',
  safety: 'Por seguridad',
  emergency: 'Emergencia',
  searching_abandoned: 'La búsqueda se canceló porque la app o la página estuvo cerrada o sin conexión unos minutos',
  stale_pre_pickup_auto_canceled: 'Se canceló porque el conductor tardó demasiado en llegar a la recogida',
  stale_arrived_pickup_no_pickup: 'Se canceló porque el viaje no empezó después de que el conductor llegó',
  stale_in_progress_auto_canceled: 'Se canceló porque el viaje llevaba demasiadas horas en curso',
  stale_destination_not_completed: 'Se canceló porque el viaje no se cerró al llegar al destino',
  no_drivers_available: 'Ningún conductor tomó el viaje',
  no_drivers_accepted: 'Ningún conductor tomó el viaje',
  search_timeout: 'Ningún conductor tomó el viaje',
  auto_canceled_no_drivers_after_5min: 'Ningún conductor tomó el viaje',
  admin_cancel: 'Cancelado por el equipo de TriciGo',
  company_no_longer_pays: 'La empresa dejó de pagar el viaje',
  business_search_expired: 'Ningún conductor tomó el envío a tiempo',
  business_canceled: 'El negocio canceló el envío',
  scheduled_price_rose: 'Cancelado porque subió el precio del viaje programado',
  rider_canceled: 'Cancelado por el pasajero',
  moto_deportiva_fallback: 'Se cambió a Moto',
  delivery_details_failed: 'No se pudieron guardar los datos del envío',
  passenger_no_show: 'El pasajero no apareció',
  user_canceled: 'Cancelado por el pasajero',
};

/**
 * `searching_abandoned` on a scheduled ride: cleanup_orphan_searching_rides
 * counts from the scheduled time, not from the app, so the app may never have
 * been closed. Key `common:cancel_reason.searching_abandoned_scheduled`.
 */
export const SCHEDULED_SEARCH_ABANDONED_TEXT = 'El viaje programado se canceló porque ningún conductor lo tomó a tiempo';

/**
 * A value shaped like a code: lowercase words joined by underscores. A single
 * lowercase word ("duplicado") is more likely a note an admin typed, so it is
 * shown; the single-word codes ("other", "safety") are all in the map.
 */
const CODE_SHAPE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

export function isKnownCancellationReason(value: string): value is KnownCancellationReason {
  return Object.prototype.hasOwnProperty.call(CANCELLATION_REASON_TEXT, value);
}

type TranslateFn = (key: string, options?: { defaultValue?: string }) => string;

/**
 * What a screen shows for rides.cancellation_reason, or null to show nothing.
 * `t` is any i18next `t`: the key carries its namespace (`common:`), so the
 * page's own namespace does not matter.
 */
export function cancellationReasonText(
  reason: string | null | undefined,
  t: TranslateFn,
  ride: { is_scheduled?: boolean | null } = {},
): string | null {
  const value = reason?.trim();
  if (!value) return null;
  if (value === 'searching_abandoned' && ride.is_scheduled) {
    return t('common:cancel_reason.searching_abandoned_scheduled', {
      defaultValue: SCHEDULED_SEARCH_ABANDONED_TEXT,
    });
  }
  if (isKnownCancellationReason(value)) {
    return t(`common:cancel_reason.${value}`, { defaultValue: CANCELLATION_REASON_TEXT[value] });
  }
  return CODE_SHAPE.test(value) ? null : value;
}
