import type { BusinessParcel, BusinessShipmentDetail } from '@tricigo/api';
import { PACKAGE_CATEGORIES } from '@tricigo/types';
import type { PackageCategory } from '@tricigo/types';
import {
  deliveryAmount, deliveryFormProblems, normalizeRecipientPhone,
  DELIVERY_MAX_INSTRUCTIONS, type DeliveryFormFields, type PackageSpecs,
} from '@tricigo/utils';
import type { AddressPoint } from './AddressPoint';

/** What is written in the form of a shipment, as it is written. */
export type ParcelFields = DeliveryFormFields & { pickupId: string; category: '' | PackageCategory; instructions: string; dropoffNotes: string };

export const emptyParcel: ParcelFields = {
  pickupId: '', recipientName: '', recipientPhone: '', description: '', category: '', instructions: '',
  weightKg: '', lengthCm: '', widthCm: '', heightCm: '', dropoffNotes: '',
};

/** The same parcel for the same person again. Its destination is asked for, and its price is another one. */
export function repeatedParcel(shipment: BusinessShipmentDetail): ParcelFields {
  const text = (value: string | number | null) => (value === null ? '' : String(value));
  return {
    pickupId: text(shipment.pickup_id), recipientName: text(shipment.recipient_name), recipientPhone: text(shipment.recipient_phone),
    description: text(shipment.description), category: PACKAGE_CATEGORIES.find((one) => one === shipment.category) ?? '',
    instructions: text(shipment.instructions), dropoffNotes: text(shipment.dropoff_notes),
    weightKg: text(shipment.weight_kg), lengthCm: text(shipment.length_cm), widthCm: text(shipment.width_cm), heightCm: text(shipment.height_cm),
  };
}

/** rides.dropoff_notes and 00848. */
export const NOTES_MAX = 200;
/** An integer in the database. */
const MAX_CM = 2_147_483_647;

/** A text of several lines without anything else that does not show. */
const hasControl = (value: string) => /\p{Cc}/u.test(value.replaceAll('\n', ''));
const measure = (raw: string) => deliveryAmount(raw, 'measure');

/** The fields of the first step that the booking (00848) would refuse, in the order they are on the page. */
export function parcelErrors(fields: ParcelFields): (keyof ParcelFields)[] {
  const errors: (keyof ParcelFields)[] = [];
  const invalid = new Set(deliveryFormProblems(fields).map(({ field }) => field));
  if (!fields.pickupId) errors.push('pickupId');
  if (invalid.has('recipient_name') || !/\p{L}/u.test(fields.recipientName) || /\p{Cc}/u.test(fields.recipientName)) errors.push('recipientName');
  // An ordinary shipment also takes a landline or a number from abroad. This one, only a Cuban mobile.
  if (!/^\+53[56]\d{7}$/.test(normalizeRecipientPhone(fields.recipientPhone))) errors.push('recipientPhone');
  if (invalid.has('description') || !/[\p{L}\p{N}]/u.test(fields.description) || hasControl(fields.description)) errors.push('description');
  if (hasControl(fields.instructions) || fields.instructions.trim().length > DELIVERY_MAX_INSTRUCTIONS) errors.push('instructions');
  if (invalid.has('weight')) errors.push('weightKg');
  for (const key of ['lengthCm', 'widthCm', 'heightCm'] as const) {
    if (fields[key].trim() && !(measure(fields[key])! <= MAX_CM)) errors.push(key);
  }
  return errors;
}

export const badNotes = (fields: ParcelFields) => hasControl(fields.dropoffNotes) || fields.dropoffNotes.trim().length > NOTES_MAX;

/** What the vehicle has to be able to carry. */
export const parcelSpecs = (fields: ParcelFields): PackageSpecs => ({
  weightKg: deliveryAmount(fields.weightKg, 'weight'),
  lengthCm: measure(fields.lengthCm),
  widthCm: measure(fields.widthCm),
  heightCm: measure(fields.heightCm),
  category: fields.category || undefined,
});

/** What the booking takes. */
export function bookedParcel(fields: ParcelFields, dropoff: AddressPoint): BusinessParcel {
  const { weightKg = null, lengthCm = null, widthCm = null, heightCm = null, category = null } = parcelSpecs(fields);
  return {
    pickupId: fields.pickupId,
    dropoffAddress: dropoff.address.replace(/\p{Cc}+/gu, ' ').trim(),
    recipientName: fields.recipientName.trim(),
    recipientPhone: normalizeRecipientPhone(fields.recipientPhone),
    description: fields.description.trim(),
    category, weightKg, lengthCm, widthCm, heightCm,
    dropoffNotes: fields.dropoffNotes.trim() || null,
    instructions: fields.instructions.trim() || null,
  };
}
