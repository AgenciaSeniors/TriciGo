import { AppError, businessParcelService, type ParcelStateRow, type ShopParcel, type ShopParcelState } from '@tricigo/api';
import { cancellationReasonText } from '@tricigo/utils';
import type { BadgeTone } from '@/components/ui/Badge';
import { SHIPMENT_STATES } from './shipmentStates';

/** What a shop reads of a parcel that had a problem (00873). One without a row here goes as any shipment. */
const PARCEL_STATES: Partial<Record<ShopParcelState, { textKey: string; tone: BadgeTone }>> = {
  at_door: { textKey: 'business_parcel.at_door', tone: 'amber' },
  waiting: { textKey: 'business_parcel.waiting', tone: 'red' },
  support: { textKey: 'business_parcel.support', tone: 'amber' },
  held: { textKey: 'business_parcel.held', tone: 'amber' },
  return_authorized: { textKey: 'business_parcel.coming_back', tone: 'orange' },
  returned: { textKey: 'business_parcel.returned', tone: 'neutral' },
  in_custody: { textKey: 'business_parcel.in_custody', tone: 'amber' },
};
/** The ride is over, and nobody knows yet whether its parcel was delivered. */
const FINISHED = { textKey: 'business_parcel.finished', tone: 'neutral' } as const;
const UNKNOWN = { textKey: 'business_shipments.unknown', tone: 'neutral' } as const;
const OPEN: readonly ShopParcelState[] = ['to_pickup', 'on_board', 'at_door', 'waiting', 'support', 'held'];

/** What is known of the parcel of a shipment. null: nothing special. undefined: it could not be read. */
export type KnownParcel = Pick<ShopParcel, 'kind' | 'state'> | null | undefined;

/** The ride is over and its parcel was read before that: it says nothing, and it has to be read again. */
export const isOld = (status: string, parcel: KnownParcel): boolean =>
  (status === 'completed' || status === 'disputed') && !!parcel && OPEN.includes(parcel.state);

/** The state of a shipment for its shop. «Entregado» only when it is known that it was. */
export function shipmentBadge(status: string, parcel: KnownParcel): { textKey: string; tone: BadgeTone } {
  const old = isOld(status, parcel);
  const special = parcel && !old ? PARCEL_STATES[parcel.state] : undefined;
  if (special) return special;
  if (status === 'completed' && (old || parcel === undefined)) return FINISHED;
  if (parcel?.kind === 'return' && (status === 'in_progress' || status === 'arrived_at_destination')) return PARCEL_STATES.return_authorized!;
  return SHIPMENT_STATES[status] ?? UNKNOWN;
}

/** Why a shipment was canceled, for its shop. Who asked for it is nobody's passenger. */
export const whyCanceled = (reason: string | null, t: (key: string, options?: Record<string, unknown>) => string): string | null =>
  reason === 'rider_canceled' ? t('web:business_shipments.canceled_by_requester') : cancellationReasonText(reason, t);

/** The parcel of one shipment, for who may read it. Before 00873 there is no such thing. */
export async function readParcel(rideId: string): Promise<ShopParcel | null> {
  try {
    return await businessParcelService.get(rideId);
  } catch (err) {
    if (err instanceof AppError && err.code === 'BUSINESS_UNAVAILABLE') return null;
    throw err;
  }
}

/** The ones of a list that have something to say. undefined: they could not be read, also when the server cannot say it yet. */
export async function readParcelStates(rideIds: readonly string[]): Promise<ReadonlyMap<string, ParcelStateRow> | undefined> {
  try {
    return new Map((await businessParcelService.getStates(rideIds)).map((row) => [row.ride_id, row]));
  } catch (err) {
    console.error('The parcels could not be read:', err);
    return undefined;
  }
}

/** What to show of one of a list. */
export const inList = (states: ReadonlyMap<string, ParcelStateRow> | undefined, rideId: string): KnownParcel => (states ? states.get(rideId) ?? null : undefined);
