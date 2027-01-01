// ============================================================
// A shipment that was confirmed and has no answer yet (TG-446).
//
// Its key and all that was asked with it stay in this tab until the server
// answers: the same key gives back the same shipment, so a lost answer, or a
// page that was loaded again, never becomes a second one. sessionStorage and
// not localStorage: it holds the name and the phone of who receives it, and
// the computer of a shop has many hands.
// ============================================================

import type { ServiceTypeSlug } from '@tricigo/types';
import type { BusinessParcel } from '@tricigo/api';
import type { AddressPoint } from './AddressPoint';
import type { ParcelFields } from './parcelDetails';

export interface ShipmentRequest {
  userId: string;
  business: { id: string; name: string };
  key: string;
  /** When it was confirmed, by the clock of this computer. */
  askedAt: number;
  quoteId: string;
  fareCup: number;
  parcel: BusinessParcel;
  /** What the form goes back to if it turns out that nothing was booked. */
  form: { fields: ParcelFields; point: AddressPoint; service: ServiceTypeSlug };
}

const KEPT = 'tricigo_business_request';

function read(): ShipmentRequest | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEPT) ?? 'null') as ShipmentRequest | null;
    return kept?.key && kept.askedAt && kept.quoteId && kept.parcel && kept.form?.fields && kept.form.point && kept.business?.id ? kept : null;
  } catch {
    return null;
  }
}

export function keepRequest(request: ShipmentRequest): void {
  // Without storage the page still holds it while it is open.
  try { sessionStorage.setItem(KEPT, JSON.stringify(request)); } catch { /* blocked or full */ }
}

/** Only that one: another account may have one of its own by now. */
export function forgetRequest(key: string): void {
  if (read()?.key === key) clear();
}

function clear(): void {
  try { sessionStorage.removeItem(KEPT); } catch { /* blocked */ }
}

/** The one of this account. What another account left in this tab is erased. */
export function keptRequest(userId: string): ShipmentRequest | null {
  const kept = read();
  if (kept?.userId === userId) return kept;
  clear();
  return null;
}
