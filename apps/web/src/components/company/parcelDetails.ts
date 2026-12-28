import {
  deliveryAmount, deliveryFormProblems, normalizeRecipientPhone,
  DELIVERY_MAX_INSTRUCTIONS, type DeliveryFormFields,
} from '@tricigo/utils';

export type ParcelFields = DeliveryFormFields & { pickupId: string; instructions: string };

export const emptyParcel: ParcelFields = {
  pickupId: '', recipientName: '', recipientPhone: '', description: '', instructions: '',
  weightKg: '', lengthCm: '', widthCm: '', heightCm: '',
};

const hasControl = (value: string) => /\p{Cc}/u.test(value.replaceAll('\n', ''));

export function parcelErrors(fields: ParcelFields) {
  const errors: (keyof ParcelFields)[] = [];
  const invalid = new Set(deliveryFormProblems(fields).map(({ field }) => field));
  if (!fields.pickupId) errors.push('pickupId');
  if (invalid.has('recipient_name') || !/\p{L}/u.test(fields.recipientName) || /\p{Cc}/u.test(fields.recipientName)) {
    errors.push('recipientName');
  }
  // Ordinary rides also accept landlines and foreign numbers. 00848 requires a Cuban mobile.
  if (!/^\+53[56]\d{7}$/.test(normalizeRecipientPhone(fields.recipientPhone))) {
    errors.push('recipientPhone');
  }
  if (invalid.has('description') || !/[\p{L}\p{N}]/u.test(fields.description) || hasControl(fields.description)) {
    errors.push('description');
  }
  if (hasControl(fields.instructions) || fields.instructions.trim().length > DELIVERY_MAX_INSTRUCTIONS) {
    errors.push('instructions');
  }
  if (invalid.has('weight')) errors.push('weightKg');
  for (const key of ['lengthCm', 'widthCm', 'heightCm'] as const) {
    const cm = deliveryAmount(fields[key], 'measure');
    if (fields[key].trim() && (!cm || cm > 2147483647)) errors.push(key);
  }
  return errors;
}

export function parcelDraft(businessId: string, fields: ParcelFields) {
  return {
    businessId,
    pickupId: fields.pickupId,
    recipientName: fields.recipientName.trim(),
    recipientPhone: normalizeRecipientPhone(fields.recipientPhone),
    description: fields.description.trim(),
    instructions: fields.instructions.trim() || null,
    weightKg: deliveryAmount(fields.weightKg, 'weight') ?? null,
    lengthCm: deliveryAmount(fields.lengthCm, 'measure') ?? null,
    widthCm: deliveryAmount(fields.widthCm, 'measure') ?? null,
    heightCm: deliveryAmount(fields.heightCm, 'measure') ?? null,
  };
}
