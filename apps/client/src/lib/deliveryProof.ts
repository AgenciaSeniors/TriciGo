// What a finished delivery proves (QA R9-05): who received the package, when the driver
// confirmed the recipient's code and the drop-off photo. The screens render these rows; the
// rules live here so they can be tested without React Native.

/** The columns of `delivery_details` the proof uses. */
export interface DeliveryProofFields {
  recipient_name: string | null;
  delivery_otp_validated_at: string | null;
  delivery_photo_url: string | null;
}

/** Each row of the proof, or null when there is nothing to show for it. */
export interface DeliveryProofRows {
  recipient: string | null;
  confirmedAt: string | null;
  photoUrl: string | null;
}

function present(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** The rows of the proof. `formatTime` shows the server timestamp in Cuba time. */
export function deliveryProofRows(
  details: DeliveryProofFields,
  formatTime: (iso: string) => string,
): DeliveryProofRows {
  const confirmed = present(details.delivery_otp_validated_at);
  return {
    recipient: present(details.recipient_name),
    confirmedAt: confirmed ? formatTime(confirmed) : null,
    photoUrl: present(details.delivery_photo_url),
  };
}

/**
 * The delivery details of a finished delivery, or null. A passenger ride reads nothing, and a
 * failed read gives null: the proof is extra, the end of the ride works without it.
 */
export async function loadDeliveryProof<T>(
  rideId: string | null | undefined,
  isDelivery: boolean,
  getDetails: (rideId: string) => Promise<T | null>,
): Promise<T | null> {
  if (!rideId || !isDelivery) return null;
  try {
    return await getDetails(rideId);
  } catch {
    return null;
  }
}
