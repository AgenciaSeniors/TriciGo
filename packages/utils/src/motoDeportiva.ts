export type MotoDeportivaStatusValue = 'hidden' | 'off' | 'offline' | 'busy' | 'available';
export interface MotoDeportivaStatus { status: MotoDeportivaStatusValue; waiting: boolean }
export interface MotoDeportivaCard {
  visible: boolean;
  requestable: boolean;
  reason: 'unavailable' | 'busy' | null;
  waitlist: 'none' | 'join' | 'joined';
}

const VALUES: readonly MotoDeportivaStatusValue[] = ['hidden', 'off', 'offline', 'busy', 'available'];
export const MOTO_DEPORTIVA_SLUG = 'moto_deportiva' as const;
/** After this many seconds searching, the rider is offered a regular moto. */
export const MOTO_FALLBACK_AFTER_S = 120;
export function parseMotoDeportivaStatus(raw: unknown): MotoDeportivaStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { status?: unknown; waiting?: unknown };
  if (typeof r.status !== 'string' || !(VALUES as readonly string[]).includes(r.status)) return null;
  return { status: r.status as MotoDeportivaStatusValue, waiting: r.waiting === true };
}

export function motoDeportivaCard(s: MotoDeportivaStatus | null): MotoDeportivaCard {
  if (!s || s.status === 'hidden') return { visible: false, requestable: false, reason: null, waitlist: 'none' };
  if (s.status === 'available') return { visible: true, requestable: true, reason: null, waitlist: 'none' };
  if (s.status === 'busy') return { visible: true, requestable: false, reason: 'busy', waitlist: 'none' };
  return { visible: true, requestable: false, reason: 'unavailable', waitlist: s.waiting ? 'joined' : 'join' };
}

export function shouldOfferMotoFallback(p: { serviceType: string | null | undefined; status: string | null | undefined; elapsedSeconds: number }): boolean {
  return p.serviceType === MOTO_DEPORTIVA_SLUG && p.status === 'searching' && p.elapsedSeconds >= MOTO_FALLBACK_AFTER_S;
}

/**
 * 00856: a sport moto can take a regular moto request, and the rider of that ride is told the driver
 * comes on a sport motorbike. Not for a Moto Deportiva request (he asked for it) nor a delivery.
 */
export function showsSportMotoNotice(ride: {
  vehicle_is_sport?: boolean | null;
  service_type?: string | null;
  ride_mode?: string | null;
} | null | undefined): boolean {
  return !!ride?.vehicle_is_sport && ride.service_type !== MOTO_DEPORTIVA_SLUG && ride.ride_mode !== 'cargo';
}
