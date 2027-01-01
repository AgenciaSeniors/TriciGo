import {
  type CancellationRatingImpact,
  type CancellationReasonCode,
  isExemptCancellationReason,
} from '@tricigo/types';

/**
 * Which consequence the cancel sheet shows. It is shown above the reasons, so
 * the rider reads it before choosing one (TG-114): with no reason yet, it is
 * the server's projection; picking an exempt reason (safety) turns it into
 * "no penalty".
 *
 * - `penalized`: cancelling now lowers the rider's rating.
 * - `none_safety`: an exempt reason (safety). Never penalized (00486), so the
 *   sheet can say why.
 * - `none`: the server projects no penalty. The reason can be the free minutes
 *   after the driver accepts or the first late cancel of the last 24 hours, and
 *   the preview does not say which, so the sheet only says "no penalty". It
 *   used to add "(primera cancelación del día)" to every case (QA R2-04).
 * - `unknown`: the preview failed. Claiming "no penalty" could be false.
 * - `null`: nothing yet (the preview is still loading).
 */
export type CancelPenaltyNotice = 'penalized' | 'none_safety' | 'none' | 'unknown';

export function cancelPenaltyNotice({
  reason,
  ratingImpact,
  previewLoading = false,
  scheduledPriceRise = false,
}: {
  reason: CancellationReasonCode | null;
  ratingImpact: CancellationRatingImpact | null | undefined;
  previewLoading?: boolean;
  scheduledPriceRise?: boolean;
}): CancelPenaltyNotice | null {
  if (scheduledPriceRise) return 'none';
  if (isExemptCancellationReason(reason)) return 'none_safety';
  if (ratingImpact) return ratingImpact.rating_penalized ? 'penalized' : 'none';
  return previewLoading ? null : 'unknown';
}
