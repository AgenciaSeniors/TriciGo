/**
 * Does the rider's TriciCoin balance cover a ride paid with TriciCoin?
 *
 * One rule for the app and the web (TG-81). The balance has to cover the
 * estimated fare plus a 20 % margin, the same check the app and the web made
 * at request time (Bug 9/26): the wait charge and a stop added on the way can
 * raise the final fare. When the wallet still falls short at the end, the
 * server charges the rest in cash (00637), so the margin only decides when we
 * warn, never what is charged.
 *
 * The booking screens show "No tienes saldo suficiente. Recarga o paga en
 * efectivo" from this, before the rider taps "Solicitar"; the request itself
 * checks it again with a fresh balance.
 */
export const WALLET_FARE_MARGIN = 1.2;

export function walletCoversFare(availableTrc: number, fareTrc: number): boolean {
  if (!Number.isFinite(fareTrc) || fareTrc <= 0) return true;
  if (!Number.isFinite(availableTrc)) return false;
  return availableTrc >= fareTrc * WALLET_FARE_MARGIN;
}
