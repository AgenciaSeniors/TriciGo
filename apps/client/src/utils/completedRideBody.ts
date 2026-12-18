import { formatCUP, formatTriciCoin } from '@tricigo/utils';

/**
 * TG-102: the body of a "Viaje completado" notification, with the amount written from the
 * notification's own data instead of the server's text.
 *
 * The server writes "Pago: 2,974 TRC. …" for a ride paid with TriciCoin (00699) and wrote
 * "Pago: $2.974 CUP. …" for every ride before it (00402). Its data carries `final_fare_cup` and
 * `payment_method` (00402, kept by send-push), so the amount is rebuilt from them: TriciCoin for a
 * ride paid with TriciCoin (1 TriciCoin = 1 CUP), CUP for any other method. No request per row.
 *
 * Returns the body unchanged when the data is not a completed ride with a positive fare and a
 * payment method, or when the body does not start with the server's "Pago: <amount>" shape.
 */
const AMOUNT_RE = /^Pago: \$?[\d.,]+ (?:CUP|TRC)/;

export function completedRideBody(body: string, data: Record<string, unknown> | null | undefined): string {
  if (!data || data.status !== 'completed') return body;
  const fare = data.final_fare_cup;
  const method = data.payment_method;
  if (typeof fare !== 'number' || !Number.isFinite(fare) || fare <= 0) return body;
  if (typeof method !== 'string' || method.length === 0) return body;
  if (!AMOUNT_RE.test(body)) return body;
  const amount = method === 'tricicoin' ? formatTriciCoin(fare) : formatCUP(fare);
  return body.replace(AMOUNT_RE, `Pago: ${amount}`);
}
