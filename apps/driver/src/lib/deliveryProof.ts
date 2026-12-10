// ============================================================
// Which delivery proofs a cargo ride already has, from the server row plus
// what this screen just uploaded.
//
// The trip view used to keep "pickup photo uploaded" and "delivery photo
// uploaded" only in React state. A driver who restarted the app (or whose app
// Android killed) was asked for both again, and the recipient's code again,
// which counts towards the 5-tries-per-10-minutes lock of
// validate_delivery_otp. get_delivery_details_for_ride already returns the
// photo URLs and when the code was validated (TG-9, point 8).
// ============================================================

/** The fields of get_delivery_details_for_ride this reads. */
export interface DeliveryProofRow {
  pickup_photo_url?: string | null;
  delivery_photo_url?: string | null;
  delivery_otp_validated_at?: string | null;
}

export interface DeliveryProofProgress {
  /** The pickup photo is on the server, or this screen uploaded it. */
  pickupDone: boolean;
  /**
   * The ride can be completed: tg_rides_require_delivery_proof wants the
   * validated code and the delivery photo, so the server row counts only with
   * both. This screen's own upload counts on its own, because the sheet only
   * lets the driver upload after the code was validated.
   */
  deliveryDone: boolean;
  /** The recipient's code was already validated: the sheet starts at the photo. */
  otpValidated: boolean;
}

export function deliveryProofProgress(
  row: DeliveryProofRow | null | undefined,
  local: { pickupUploaded: boolean; deliveryUploaded: boolean },
): DeliveryProofProgress {
  const otpValidated = !!row?.delivery_otp_validated_at;
  return {
    pickupDone: local.pickupUploaded || !!row?.pickup_photo_url,
    deliveryDone: local.deliveryUploaded || (!!row?.delivery_photo_url && otpValidated),
    otpValidated,
  };
}
