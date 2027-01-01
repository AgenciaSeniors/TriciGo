// ============================================================
// A shipment that was confirmed and has no answer yet (TG-446).
//
// Its key and all that was asked with it stay in this tab until the server
// answers: the same key gives back the same shipment, so a lost answer, or a
// page that was loaded again, never becomes a second one. sessionStorage and
// not localStorage: it holds the name and the phone of who receives it, and
// the computer of a shop has many hands.
//
// THE RULE: a key is erased only when the server said what became of IT: it
// booked it, it refused the only time it was sent, or settle() asked. Another
// shipment on its way, a list of rides or another account say nothing of it:
// its copy can still arrive, and book when nobody waits for it.
// ============================================================

import { businessDeliveryService, type SettledRequest } from '@tricigo/api';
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
  /** The server closed it without a shipment, and this person has not seen it: what they wrote goes back to the form. */
  closed?: true;
}
/** What is left of a request that lost its place here: enough to ask the server, and nothing of anybody. */
export interface ParkedRequest { userId: string; businessId: string; key: string }

const KEPT = 'tricigo_business_request';
const PARKED = 'tricigo_business_request_keys';
/** What could not be written in the storage (blocked, or full): the page still holds it while it is open. */
const memory = new Map<string, string>();

function load(name: string): unknown {
  try {
    return JSON.parse(memory.get(name) ?? sessionStorage.getItem(name) ?? 'null');
  } catch {
    return null;
  }
}

function store(name: string, value: unknown): void {
  memory.delete(name);
  const text = value === null ? null : JSON.stringify(value);
  try {
    if (text === null) sessionStorage.removeItem(name);
    else sessionStorage.setItem(name, text);
  } catch {
    if (text !== null) memory.set(name, text);
  }
}

const parkedKeys = () => (load(PARKED) ?? []) as ParkedRequest[];

function read(): ShipmentRequest | null {
  const kept = load(KEPT) as ShipmentRequest | null;
  return kept?.key && kept.askedAt && kept.quoteId && kept.parcel && kept.form?.fields && kept.form.point && kept.business?.id ? kept : null;
}

export function keepRequest(request: ShipmentRequest): void {
  park(request.key);
  store(KEPT, request);
}

/** There is room for one with its data. The one that leaves without an answer leaves its key. */
function park(next?: string): void {
  const kept = read();
  if (!kept || kept.closed || kept.key === next) return;
  store(PARKED, [...parkedKeys().filter((one) => one.key !== kept.key), { userId: kept.userId, businessId: kept.business.id, key: kept.key }]);
}

/** Only for an answer of the server about that key (THE RULE). Only that one: another account may have one of its own by now. */
export function forgetRequest(key: string): void {
  if (read()?.key === key) store(KEPT, null);
  const parked = parkedKeys();
  const left = parked.filter((one) => one.key !== key);
  if (left.length < parked.length) store(PARKED, left.length ? left : null);
}

/**
 * Asks the server what became of it, and only then erases its key. An error is no answer: it throws, and all of it stays.
 * `keepForm`: if there is no shipment, what was written waits for the form, which is not on the page.
 */
export async function settle({ businessId, key }: Pick<ParkedRequest, 'businessId' | 'key'>, keepForm = false): Promise<SettledRequest> {
  const settled = await businessDeliveryService.settleRequest(businessId, key);
  const kept = read();
  if (settled.result === 'closed' && keepForm && kept?.key === key) keepRequest({ ...kept, closed: true });
  else forgetRequest(key);
  return settled;
}

/**
 * The one of this account. The name and the phone that another account left in this tab are erased: they are of a customer
 * of a shop, and this person is not of it. Its key is not, because nobody else can ask the server about it: it waits, alone,
 * for that account to come back (parkedRequest). One that was settled already leaves nothing.
 */
export function keptRequest(userId: string): ShipmentRequest | null {
  const kept = read();
  if (kept?.userId === userId) return kept;
  park();
  store(KEPT, null);
  return null;
}

/** A key that this account left here without an answer. */
export const parkedRequest = (userId: string): ParkedRequest | null => parkedKeys().find((one) => one.userId === userId) ?? null;

/** One that the server closed already, and this person leaves for another shipment. */
export function dropClosed(): void {
  if (read()?.closed) store(KEPT, null);
}
