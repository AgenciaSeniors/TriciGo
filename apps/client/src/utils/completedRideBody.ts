import { formatCUP, formatTriciCoin } from '@tricigo/utils';

/**
 * TG-102: the body of a "Viaje completado" notification, with the amount written as the app writes
 * it, from the notification's own data. No request per row.
 *
 * The server wrote two shapes:
 * - before 00699: "Pago: $2.974 CUP. …" for every ride. Its data took the payment method before
 *   complete_ride_and_pay turned a ride the wallet did not cover into mixed (00637; case A6 of
 *   supabase/tests/00699), so a "tricicoin" there may have been paid partly in cash. The body keeps
 *   CUP: the amount is only rewritten without the dollar sign and the dotted thousands.
 * - since 00699: "Pago: 2,974 TRC. …" on a ride paid with TriciCoin and "… CUP. …" on any other,
 *   with the method read when the ride was settled, also in the data. Only this shape can say
 *   TriciCoin (1 TriciCoin = 1 CUP).
 *
 * Returns the body unchanged when the data is not a completed ride with a positive fare and a
 * payment method, or when the body has neither shape.
 */
const LEGACY_RE = /^Pago: \$[\d.,]+ CUP/;
const CURRENT_RE = /^Pago: [\d,]+ (TRC|CUP)/;

export function completedRideBody(body: string, data: Record<string, unknown> | null | undefined): string {
  if (!data || data.status !== 'completed') return body;
  const fare = data.final_fare_cup;
  const method = data.payment_method;
  if (typeof fare !== 'number' || !Number.isFinite(fare) || fare <= 0) return body;
  if (typeof method !== 'string' || method.length === 0) return body;

  if (LEGACY_RE.test(body)) return body.replace(LEGACY_RE, `Pago: ${formatCUP(fare)}`);

  const current = CURRENT_RE.exec(body);
  if (!current) return body;
  const amount = current[1] === 'TRC' && method === 'tricicoin' ? formatTriciCoin(fare) : formatCUP(fare);
  return body.replace(CURRENT_RE, `Pago: ${amount}`);
}
