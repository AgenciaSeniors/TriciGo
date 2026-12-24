import { formatCUP, formatTriciCoin } from '@tricigo/utils';

/**
 * TG-102: the body of a "Viaje completado" notification, with the amount written as the app writes
 * it, from the notification's own data. No request per row.
 *
 * The server wrote two shapes that need it:
 * - before 00699: "Pago: $2.974 CUP. …" for every ride. Its data took the payment method before
 *   complete_ride_and_pay turned a ride the wallet did not cover into mixed (00637; case A6 of
 *   supabase/tests/00699), so a "tricicoin" there may have been paid partly in cash. The body keeps
 *   CUP: the amount is only rewritten without the dollar sign and the dotted thousands.
 * - since 00699: "Pago: 2,974 TRC. …" on a ride paid with TriciCoin and "… CUP. …" on any other,
 *   with the method read when the ride was settled, also in the data. Only this shape can say
 *   TriciCoin (1 TriciCoin = 1 CUP).
 * Since 00815 (TG-469) the server writes "Pago: 2,974 TriciCoin. …" itself, and that body needs
 * nothing. The rows already saved keep "TRC", so they still need the second shape.
 *
 * Only a notification of category "ride" with a ride id and status "completed", a positive fare and
 * a payment method is rewritten, and only when the whole amount and unit match one of the two shapes
 * and the amount is the data's fare. Any other body comes back unchanged.
 */
// The unit must end the word: "CUPONES" or "TRCX" is not a unit.
const LEGACY_RE = /^Pago: \$(\d{1,3}(?:\.\d{3})*) CUP(?![\p{L}\p{N}])/u;
const CURRENT_RE = /^Pago: (\d{1,3}(?:,\d{3})*) (TRC|CUP)(?![\p{L}\p{N}])/u;

function sameAmount(written: string, fare: number): boolean {
  return Number(written.replace(/[.,]/g, '')) === Math.round(fare);
}

export function completedRideBody(
  category: string,
  body: string,
  data: Record<string, unknown> | null | undefined,
): string {
  if (category !== 'ride' || !data || data.status !== 'completed') return body;
  if (typeof data.ride_id !== 'string' || data.ride_id.length === 0) return body;
  const fare = data.final_fare_cup;
  const method = data.payment_method;
  if (typeof fare !== 'number' || !Number.isFinite(fare) || fare <= 0) return body;
  if (typeof method !== 'string' || method.length === 0) return body;

  const legacy = LEGACY_RE.exec(body);
  if (legacy) {
    return sameAmount(legacy[1]!, fare) ? body.replace(LEGACY_RE, `Pago: ${formatCUP(fare)}`) : body;
  }

  const current = CURRENT_RE.exec(body);
  if (!current || !sameAmount(current[1]!, fare)) return body;
  const amount = current[2] === 'TRC' && method === 'tricicoin' ? formatTriciCoin(fare) : formatCUP(fare);
  return body.replace(CURRENT_RE, `Pago: ${amount}`);
}
