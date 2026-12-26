// ============================================================
// TriciGo — Fare Presentation Helpers
//
// Display-layer helpers that read DB-shaped `Ride` rows and answer
// "what number should appear on screen / in a PDF / in a receipt".
//
// Distinct from `fareCalculator.ts` (pure functions for pre-completion
// estimate computation). These helpers know the post-completion data
// model — specifically the gap that `rides.final_fare_cup` does NOT
// include `tip_amount` (the `add_tip` RPC updates only `tip_amount`
// without recomputing `final_fare_cup`).
// ============================================================

import { TRICICOIN_NAME } from './currency';
import { roundLikeServer } from './serverRounding';

/**
 * Minimum DB shape needed to tell the rider what a ride costs them.
 * Loose Pick<Ride, ...> typing so callers can pass partial rows.
 */
export interface RiderExpectedFareInput {
  final_fare_cup?: number | null;
  estimated_fare_cup?: number | null;
  /**
   * Promo, apology coupon, partner place and shared-ride discount, all in
   * one number. `tg_rides_validate_promo_discount` sets it on the server
   * and caps it at the estimate.
   */
  discount_amount_cup?: number | null;
}

/**
 * What the rider pays for a ride, in CUP, before any tip.
 *
 * Once the ride is completed this is `final_fare_cup`, which
 * `complete_ride_and_pay` writes with the discount already taken off.
 * Before that it is the estimate minus the discount: `estimated_fare_cup`
 * is the gross fare (the snapshot contract), and the discount comes off
 * only when the ride is charged. Showing the estimate alone made the
 * discount the rider saw while booking disappear once they asked for the
 * ride (ride 278742d6, 2026-11-19: 6,656 shown, 5,990 charged).
 *
 * Wait time is added only at completion, so it is not here.
 */
export function riderExpectedFareCup(ride: RiderExpectedFareInput): number {
  if (ride.final_fare_cup != null) return ride.final_fare_cup;
  const estimate = ride.estimated_fare_cup ?? 0;
  const discount = ride.discount_amount_cup ?? 0;
  return Math.max(estimate - discount, 0);
}

export interface RiderExpectedFareTrcInput extends RiderExpectedFareInput {
  final_fare_trc?: number | null;
  estimated_fare_trc?: number | null;
}

/**
 * TRC equivalent of `riderExpectedFareCup`, or null when the ride has no
 * TRC fare (cash and corporate rides).
 *
 * The discount is in CUP. Since 00655 a ride's TRC fare equals its CUP
 * fare, so this takes the same amount off; for an older row where the two
 * differ, the discount is scaled by the TRC/CUP ratio of the estimate, as
 * the booking screen does.
 */
export function riderExpectedFareTrc(ride: RiderExpectedFareTrcInput): number | null {
  if (ride.final_fare_trc != null) return ride.final_fare_trc;
  const estimateTrc = ride.estimated_fare_trc;
  if (estimateTrc == null) return null;
  const discount = ride.discount_amount_cup ?? 0;
  if (discount <= 0) return estimateTrc;
  const estimateCup = ride.estimated_fare_cup ?? 0;
  if (estimateCup <= 0) return Math.max(estimateTrc - discount, 0);
  const netCup = Math.max(estimateCup - discount, 0);
  return Math.round(estimateTrc * (netCup / estimateCup));
}

/**
 * Minimum DB shape needed to compute the rider-side "total cobrado":
 * the fare the wallet was actually debited for, including tip.
 *
 * Loose Pick<Ride, ...> typing so callers can pass partial rows
 * (e.g. trips lists that don't select all columns).
 */
export interface RiderChargedTotalInput extends RiderExpectedFareInput {
  tip_amount?: number | null;
}

/**
 * Canonical "total cobrado al cliente" in CUP.
 *
 * The `complete_ride_and_pay` RPC writes `rides.final_fare_cup` =
 * fare + wait_charge - discount, but does NOT include `tip_amount`
 * (tips are added later by the `add_tip` RPC, which only increments
 * `rides.tip_amount` and never rewrites `final_fare_cup`).
 *
 * However, when a rider adds a tip, the wallet IS debited for
 * `final_fare_cup + tip_amount`. So `final_fare_cup` alone is NOT a
 * truthful "total charged" — using it in receipts/UIs produces the
 * visible math fail `subtotal $200 + tip $20 = total $200`.
 *
 * This helper closes the gap by summing the tip back into the total.
 * Use it everywhere the rider sees "Total cobrado", "Total pagado",
 * or any equivalent label.
 *
 * Driver-side `tripNetEarnings()` already adds tip separately to the
 * driver's net (because the driver receives 100% of the tip on top
 * of their commission-net fare share), so this helper is rider-only.
 *
 * Before completion there is no `final_fare_cup`, and the fare falls back
 * to `riderExpectedFareCup` (the estimate minus the discount).
 */
export function riderChargedTotal(ride: RiderChargedTotalInput): number {
  const fare = riderExpectedFareCup(ride);
  const tip = ride.tip_amount ?? 0;
  return fare + tip;
}

/**
 * TRC equivalent for tricicoin-paid rides. Returns null when the ride
 * row has no TRC fields (typically cash/mixed/corporate rides).
 *
 * Mirrors `riderChargedTotal` so the wallet-debited TRC total matches
 * the CUP total shown.
 */
export interface RiderChargedTotalTrcInput extends RiderExpectedFareTrcInput {
  /** Tip in CUP (1 TRC = 1 CUP peg, so no conversion needed). */
  tip_amount?: number | null;
}

export function riderChargedTotalTrc(ride: RiderChargedTotalTrcInput): number | null {
  const fareTrc = riderExpectedFareTrc(ride);
  if (fareTrc == null) return null;
  const tip = ride.tip_amount ?? 0;
  return fareTrc + tip;
}

// ──────────────────────────────────────────────
// Was the ride charged?
// ──────────────────────────────────────────────

/**
 * - `charged`: the ride was completed and paid.
 * - `estimated`: nothing was charged yet; the amount is what it should cost.
 * - `not_charged`: the ride was canceled and nobody paid anything.
 * - `cancellation_fee`: canceled, with the fee that existed until 00373.
 */
export type RideChargeKind = 'charged' | 'estimated' | 'not_charged' | 'cancellation_fee';

export interface RideCharge {
  kind: RideChargeKind;
  /** The amount that goes with `kind`, in CUP: 0 when nothing was charged. */
  cup: number;
}

export interface RideChargeInput extends RiderChargedTotalInput {
  status: string;
  cancellation_fee_cup?: number | null;
}

/**
 * The one rule for what a screen may call "charged" (TG-123). The ride status
 * decides, never the presence of a number: `riderChargedTotal` falls back to
 * the estimate, so a canceled ride with no driver read "Total cobrado 6,384 CUP".
 *
 * A disputed ride was normally completed and paid before the dispute, so it
 * counts as charged when it has a final fare. One disputed before it was
 * completed has none, and stays an estimate.
 *
 * `final_fare_cup` already has the discount taken off by
 * `complete_ride_and_pay`: never subtract `discount_amount_cup` from it again.
 * The estimate is gross, so there the discount does come off.
 */
export function rideCharge(ride: RideChargeInput): RideCharge {
  if (ride.status === 'canceled') {
    const fee = ride.cancellation_fee_cup ?? 0;
    return fee > 0 ? { kind: 'cancellation_fee', cup: fee } : { kind: 'not_charged', cup: 0 };
  }
  if ((ride.status === 'completed' || ride.status === 'disputed') && ride.final_fare_cup != null) {
    return { kind: 'charged', cup: riderChargedTotal(ride) };
  }
  return { kind: 'estimated', cup: riderExpectedFareCup({ ...ride, final_fare_cup: null }) };
}

// ──────────────────────────────────────────────
// One breakdown for every place that shows a price (TG-36)
// ──────────────────────────────────────────────
//
// COPIED word for word, from here to "End of the shared breakdown", in
// supabase/functions/_shared/fare-breakdown.ts: an Edge Function cannot import this package.
// fare-breakdown.test.ts compares the two texts. Change both.
//
// Nothing here works out a price. complete_ride_and_pay charges
//   (estimate - discount) + waiting
// and the estimate the rider accepted already has the time band, the zone minimum, the weather,
// the stops and any raise in it (strict pricing parity, 00299). These functions only say how the
// amounts the server recorded add up, so the lines always add up to the total.

export type FareLineKey = 'trip' | 'stops' | 'raise' | 'discount' | 'share' | 'company' | 'wait' | 'tip';

/** One line of a price. The lines of a price add up to its total. */
export interface FareLine {
  key: FareLineKey;
  /** CUP. Negative when it takes money off. */
  cup: number;
  /** `wait`: whole minutes the driver waited. `raise`: percent over the first price. */
  count?: number;
}

/** What the lines need from a `rides` row. */
export interface FareLinesRide {
  estimated_fare_cup?: number | null;
  final_fare_cup?: number | null;
  /** Promotion, apology coupon, partner place and shared ride, all in one number. */
  discount_amount_cup?: number | null;
  shared_ride_discount_cup?: number | null;
  fare_raise_cup?: number | null;
  fare_raise_pct?: number | null;
  wait_time_charge_cup?: number | null;
  wait_time_minutes?: number | null;
  tip_amount?: number | null;
}

/** What the pricing snapshots of a ride add to its row. */
export interface RideFareRecord {
  /** The detour surcharge of the stops (00386), already in the estimate. */
  stopsCup: number;
  /** The company pays less commission, so its charge is below the estimate. */
  companyRate: boolean;
  /** The zone whose minimum is this fare (00725: the airport). */
  zone: string | null;
  /** The time band of the price, "HH:MM" on Cuba's clock. */
  band: { from: string; to: string } | null;
}

/** The columns of `ride_pricing_snapshots` the record comes from, with the zone and band embedded. */
export interface FareSnapshotRow {
  snapshot_type: string;
  total?: number | null;
  surge_multiplier?: number | string | null;
  /** The estimate before any stop, without the raise (00386, 00708). */
  pre_waypoints_total?: number | null;
  zone_min_fare?: number | null;
  corporate_commission_rate?: number | string | null;
  default_commission_rate_snapshot?: number | string | null;
  zone?: { name?: string | null } | null;
  rule?: { time_window_start?: string | null; time_window_end?: string | null } | null;
}

function wholeCup(n: number | null | undefined): number {
  return n != null && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

/**
 * The lines of a ride. `charged` is `rideCharge(ride).kind === 'charged'`: before that there is
 * no waiting charge and no tip.
 *
 * On a charged ride the price before the discount is read back from the charge. For a ride with an
 * estimate snapshot that is the estimate; for an older one, whose fare was worked out again at the
 * end, it is what was charged. Either way the lines add up.
 */
export function rideFareLines(ride: FareLinesRide, charged: boolean, record: RideFareRecord | null): FareLine[] {
  const quoted = wholeCup(ride.estimated_fare_cup);
  const fare = wholeCup(ride.final_fare_cup);
  const wait = charged ? Math.min(wholeCup(ride.wait_time_charge_cup), fare) : 0;
  // The server never takes off more than the fare.
  const discount = Math.min(wholeCup(ride.discount_amount_cup), quoted);
  const share = Math.min(wholeCup(ride.shared_ride_discount_cup), discount);
  const gross = charged ? fare - wait + discount : quoted;
  const company = charged && record?.companyRate && gross < quoted ? gross - quoted : 0;
  const before = gross - company;
  const raise = Math.min(wholeCup(ride.fare_raise_cup), before);
  const stops = Math.min(wholeCup(record?.stopsCup), before - raise);
  const lines: FareLine[] = [
    { key: 'trip', cup: before - raise - stops },
    { key: 'stops', cup: stops },
    { key: 'raise', cup: raise, count: wholeCup(ride.fare_raise_pct) },
    { key: 'discount', cup: share - discount },
    { key: 'share', cup: -share },
    { key: 'company', cup: company },
    { key: 'wait', cup: wait, count: wholeCup(ride.wait_time_minutes) },
    { key: 'tip', cup: charged ? wholeCup(ride.tip_amount) : 0 },
  ];
  return lines.filter((line) => line.key === 'trip' || line.cup !== 0);
}

/** "HH:MM" from "HH:MM" or "HH:MM:SS". */
function hhmm(time: string | null | undefined): string | null {
  const m = /^(\d{2}:\d{2})/.exec(time ?? '');
  return m ? m[1]! : null;
}

function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** RIDE_CONFIG.FARE_ESTIMATE_TTL_MS: how long a quote can be booked. */
export const QUOTE_TTL_MINUTES = 5;

/**
 * What the snapshots say about a ride's price. Only what is certain:
 * - the stops, while the ride has any (`hasStops`): a stop that was removed leaves its column set;
 * - the zone minimum, only when it is the fare: the server records it for every ride that crosses
 *   the zone (00725);
 * - the band, for a ride booked for now. `bookedAt` is the clock of Cuba when it was booked, or
 *   null for a ride booked for later: the server records the band of the booking, not of the ride.
 *   A quote can be booked for five minutes, so right after a band starts the price can still be
 *   the one before, and the band is not said.
 */
export function rideFareRecord(input: {
  snapshots: readonly FareSnapshotRow[];
  raiseCup: number | null | undefined;
  hasStops: boolean;
  bookedAt: string | null;
}): RideFareRecord {
  const estimate = input.snapshots.find((s) => s.snapshot_type === 'estimate');
  const final = input.snapshots.find((s) => s.snapshot_type === 'final');
  const companyRate = final?.corporate_commission_rate != null
    && final.default_commission_rate_snapshot != null
    && Number(final.corporate_commission_rate) < Number(final.default_commission_rate_snapshot);
  if (!estimate) return { stopsCup: 0, companyRate, zone: null, band: null };

  const beforeRaise = wholeCup(estimate.total) - wholeCup(input.raiseCup);
  const stopsCup = input.hasStops && estimate.pre_waypoints_total != null
    ? Math.max(0, beforeRaise - wholeCup(estimate.pre_waypoints_total))
    : 0;

  const zoneMin = wholeCup(estimate.zone_min_fare);
  const weather = Math.max(1, Number(estimate.surge_multiplier) || 1);
  const zoneIsTheFare = zoneMin > 0 && beforeRaise - stopsCup === Math.round(zoneMin * weather);

  const from = hhmm(estimate.rule?.time_window_start);
  const to = hhmm(estimate.rule?.time_window_end);
  const booked = hhmm(input.bookedAt);
  // Minutes across midnight. A band whose hours changed since then can leave the booking outside.
  const after = (start: string, end: string) => (minutesOf(end) - minutesOf(start) + 1440) % 1440;
  const sinceStart = from && booked ? after(from, booked) : 0;
  const inBand = from && to ? sinceStart >= QUOTE_TTL_MINUTES && sinceStart < (after(from, to) || 1440) : false;

  return {
    stopsCup,
    companyRate,
    zone: zoneIsTheFare ? estimate.zone?.name ?? null : null,
    band: from && to && booked && inBand ? { from, to } : null,
  };
}

/** Why a price is what it is. These are already inside a line: they add nothing. */
export interface FareReasons {
  band: { from: string; to: string } | null;
  /** The weather multiplier, or null without one. */
  weather: number | null;
  zone: string | null;
  /** The band's minimum fare set the price. Known when quoting; the server does not record it. */
  minimum: boolean;
}

export function rideFareReasons(
  ride: { surge_multiplier?: number | string | null },
  record: RideFareRecord | null,
): FareReasons {
  const weather = Number(ride.surge_multiplier);
  return {
    band: record?.band ?? null,
    weather: weather > 1 ? weather : null,
    zone: record?.zone ?? null,
    minimum: false,
  };
}

/**
 * The words of a price, in the languages of the apps. The screens say them with
 * `common:fare_detail.<word>`; the PDF and the e-mail, which cannot load i18n, with this copy.
 * fareWords.test.ts keeps them the same.
 */
export const FARE_WORDS = {
  es: {
    title: 'Desglose de tarifa',
    trip: 'Tarifa del viaje',
    stops: 'Recargo por paradas',
    raise: 'Aumento de la oferta (+{{pct}} %)',
    discount: 'Descuento',
    share: 'Descuento por compartir el viaje',
    company: 'Ajuste por tarifa de empresa',
    wait: 'Cargo por espera',
    wait_minutes: 'Cargo por espera ({{min}} min)',
    tip: 'Propina',
    total_charged: 'Total cobrado',
    total_estimated: 'Tarifa estimada',
    band: 'Precio de la franja de {{from}} a {{to}} (hora de Cuba)',
    weather: 'Incluye ×{{times}} por mal tiempo',
    zone: 'Tarifa mínima de zona: {{zone}}',
    minimum: 'Se aplicó la tarifa mínima',
  },
  en: {
    title: 'Fare breakdown',
    trip: 'Trip fare',
    stops: 'Stops surcharge',
    raise: 'Offer increase (+{{pct}}%)',
    discount: 'Discount',
    share: 'Shared ride discount',
    company: 'Company rate adjustment',
    wait: 'Waiting charge',
    wait_minutes: 'Waiting charge ({{min}} min)',
    tip: 'Tip',
    total_charged: 'Total charged',
    total_estimated: 'Estimated fare',
    band: 'Price for {{from}} to {{to}} (Cuba time)',
    weather: 'Includes ×{{times}} for bad weather',
    zone: 'Zone minimum fare: {{zone}}',
    minimum: 'Minimum fare applied',
  },
  pt: {
    title: 'Detalhes da tarifa',
    trip: 'Tarifa da viagem',
    stops: 'Acréscimo por paradas',
    raise: 'Aumento da oferta (+{{pct}} %)',
    discount: 'Desconto',
    share: 'Desconto por compartilhar a viagem',
    company: 'Ajuste pela tarifa da empresa',
    wait: 'Taxa de espera',
    wait_minutes: 'Taxa de espera ({{min}} min)',
    tip: 'Gorjeta',
    total_charged: 'Total cobrado',
    total_estimated: 'Tarifa estimada',
    band: 'Preço do horário das {{from}} às {{to}} (hora de Cuba)',
    weather: 'Inclui ×{{times}} por mau tempo',
    zone: 'Tarifa mínima da zona: {{zone}}',
    minimum: 'Tarifa mínima aplicada',
  },
} as const;

export type FareLanguage = keyof typeof FARE_WORDS;
export type FareWord = keyof (typeof FARE_WORDS)['es'];

/** A word of the price and the values it carries. */
export interface FarePhrase {
  word: FareWord;
  vars?: Record<string, string | number>;
}

/** The language of a receipt: Spanish for every language the apps do not have. */
export function fareLanguage(language: string | null | undefined): FareLanguage {
  const code = (language ?? '').slice(0, 2).toLowerCase();
  return code === 'en' || code === 'pt' ? code : 'es';
}

export function fareLinePhrase(line: FareLine): FarePhrase {
  if (line.key === 'wait') {
    return line.count ? { word: 'wait_minutes', vars: { min: line.count } } : { word: 'wait' };
  }
  if (line.key === 'raise') return { word: 'raise', vars: { pct: line.count ?? 0 } };
  return { word: line.key };
}

export function fareReasonPhrases(reasons: FareReasons): FarePhrase[] {
  const phrases: FarePhrase[] = [];
  if (reasons.zone) phrases.push({ word: 'zone', vars: { zone: reasons.zone } });
  else if (reasons.minimum) phrases.push({ word: 'minimum' });
  if (reasons.weather) phrases.push({ word: 'weather', vars: { times: Number(reasons.weather.toFixed(2)) } });
  if (reasons.band) phrases.push({ word: 'band', vars: { from: reasons.band.from, to: reasons.band.to } });
  return phrases;
}

function withValues(text: string, vars: Record<string, string | number> | undefined): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars?.[name] ?? ''));
}

/** A phrase in the language of a receipt, without i18n. */
export function sayFare(language: FareLanguage, phrase: FarePhrase): string {
  return withValues(FARE_WORDS[language][phrase.word], phrase.vars);
}

/** "1,516 CUP": every surface writes a whole amount this way. */
export function fareAmount(cup: number, unit = 'CUP'): string {
  return `${Math.round(cup).toLocaleString('es-CU')} ${unit}`;
}

/**
 * "7,484 CUP" for the trip fare, "+1,516 CUP" and "-299 CUP" for what is added and taken off.
 * `unit` is "TriciCoin" where the app shows a TriciCoin ride in TriciCoin (1 TriciCoin = 1 CUP).
 */
export function fareLineAmount(line: FareLine, unit = 'CUP'): string {
  const amount = fareAmount(Math.abs(line.cup), unit);
  if (line.key === 'trip') return amount;
  return line.cup < 0 ? `-${amount}` : `+${amount}`;
}

// What the driver charges and what is left (TG-332). The same amounts on the driver's screens, the
// PDF and the e-mail, in the words of the driver app (driver:trip.*).

/** What the lines need from the `rides` row of a charged ride. */
export interface DriverFareRide {
  final_fare_cup?: number | null;
  wait_time_charge_cup?: number | null;
  wait_time_minutes?: number | null;
  tip_amount?: number | null;
}

/** What is not on the row. Null when it could not be read: what depends on it is left out, never guessed. */
export interface DriverFareMoney {
  /** `commission_amount` and `commission_rate` of the 'final' snapshot, the ones that were charged. */
  commissionCup: number | null;
  commissionRate: number | string | null;
  /** The promotion subsidy the server paid the driver (its own ledger transaction). 0 without one. */
  subsidyCup: number | null;
}

export interface DriverFare {
  /** trip + wait = fare; fare - commission + tip + subsidy = keeps. */
  tripCup: number;
  waitCup: number;
  waitMinutes: number;
  fareCup: number;
  commissionCup: number | null;
  commissionPct: number | null;
  tipCup: number;
  subsidyCup: number;
  keepsCup: number | null;
}

export function driverFare(ride: DriverFareRide, money: DriverFareMoney): DriverFare {
  const fareCup = wholeCup(ride.final_fare_cup);
  const waitCup = Math.min(wholeCup(ride.wait_time_charge_cup), fareCup);
  const tipCup = wholeCup(ride.tip_amount);
  const commissionCup = money.commissionCup == null ? null : wholeCup(money.commissionCup);
  const pct = Number(money.commissionRate) * 100;
  return {
    tripCup: fareCup - waitCup,
    waitCup,
    waitMinutes: wholeCup(ride.wait_time_minutes),
    fareCup,
    commissionCup,
    commissionPct: money.commissionRate == null || !Number.isFinite(pct) ? null : Number(pct.toFixed(1)),
    tipCup,
    subsidyCup: wholeCup(money.subsidyCup),
    keepsCup: commissionCup == null || money.subsidyCup == null
      ? null
      : fareCup - commissionCup + tipCup + wholeCup(money.subsidyCup),
  };
}

export const DRIVER_FARE_WORDS = {
  es: {
    trip_fare: 'Tarifa del viaje',
    wait_charge: 'Cargo por espera',
    wait_charge_minutes: 'Cargo por espera ({{min}} min)',
    total_fare: 'Tarifa total',
    platform_commission: 'Comisión TriciGo',
    platform_commission_pct: 'Comisión plataforma ({{pct}}%)',
    tip: 'Propina',
    promo_subsidy: 'Subsidio de la promoción',
    you_keep: 'Te quedas con',
  },
  en: {
    trip_fare: 'Trip fare',
    wait_charge: 'Waiting charge',
    wait_charge_minutes: 'Waiting charge ({{min}} min)',
    total_fare: 'Total fare',
    platform_commission: 'TriciGo commission',
    platform_commission_pct: 'Platform commission ({{pct}}%)',
    tip: 'Tip',
    promo_subsidy: 'Promotion subsidy',
    you_keep: 'You keep',
  },
  pt: {
    trip_fare: 'Tarifa da viagem',
    wait_charge: 'Taxa de espera',
    wait_charge_minutes: 'Taxa de espera ({{min}} min)',
    total_fare: 'Tarifa total',
    platform_commission: 'Comissão TriciGo',
    platform_commission_pct: 'Comissão da plataforma ({{pct}}%)',
    tip: 'Gorjeta',
    promo_subsidy: 'Subsídio da promoção',
    you_keep: 'Você fica com',
  },
} as const;

export type DriverFareWord = keyof (typeof DRIVER_FARE_WORDS)['es'];

/** A driver's line: the word, its values and the amount as it is read. */
export interface DriverFareRow {
  word: DriverFareWord;
  vars?: Record<string, string | number>;
  amount: string;
}

/** The driver's lines, in order. `unit` as in fareLineAmount. */
export function driverFareRows(fare: DriverFare, unit?: string): DriverFareRow[] {
  const rows: DriverFareRow[] = [{ word: 'trip_fare', amount: fareAmount(fare.tripCup, unit) }];
  if (fare.waitCup > 0) {
    const amount = `+${fareAmount(fare.waitCup, unit)}`;
    rows.push(fare.waitMinutes > 0
      ? { word: 'wait_charge_minutes', vars: { min: fare.waitMinutes }, amount }
      : { word: 'wait_charge', amount });
  }
  rows.push({ word: 'total_fare', amount: fareAmount(fare.fareCup, unit) });
  if (fare.commissionCup != null) {
    const amount = `-${fareAmount(fare.commissionCup, unit)}`;
    rows.push(fare.commissionPct == null
      ? { word: 'platform_commission', amount }
      : { word: 'platform_commission_pct', vars: { pct: fare.commissionPct }, amount });
  }
  if (fare.tipCup > 0) rows.push({ word: 'tip', amount: `+${fareAmount(fare.tipCup, unit)}` });
  if (fare.subsidyCup > 0) rows.push({ word: 'promo_subsidy', amount: `+${fareAmount(fare.subsidyCup, unit)}` });
  return rows;
}

export function sayDriverFare(language: FareLanguage, row: Pick<DriverFareRow, 'word' | 'vars'>): string {
  return withValues(DRIVER_FARE_WORDS[language][row.word], row.vars);
}

// The rest of a receipt that the PDF and the e-mail say the same (receiptTemplate.test.ts compares
// the names with rider:service_type.* and rider:payment.*). A slug we do not know is printed as it came.

export const RECEIPT_SERVICE_NAMES: Record<FareLanguage, Record<string, string>> = {
  es: {
    bicicleta_envio: 'Bicicleta', moto_deportiva: 'Moto Deportiva', triciclo_basico: 'Triciclo', triciclo_premium: 'Triciclo Premium',
    triciclo_cargo: 'Triciclo Cargo', moto_standard: 'Moto', auto_standard: 'Auto', auto_confort: 'Confort', mensajeria: 'Mensajería',
  },
  en: {
    bicicleta_envio: 'Bicycle', moto_deportiva: 'Sport Motorbike', triciclo_basico: 'Tricycle', triciclo_premium: 'Premium Tricycle',
    triciclo_cargo: 'Tricycle Cargo', moto_standard: 'Motorcycle', auto_standard: 'Car', auto_confort: 'Comfort', mensajeria: 'Delivery',
  },
  pt: {
    bicicleta_envio: 'Bicicleta', moto_deportiva: 'Moto Esportiva', triciclo_basico: 'Triciclo', triciclo_premium: 'Triciclo Premium',
    triciclo_cargo: 'Triciclo Cargo', moto_standard: 'Moto', auto_standard: 'Carro', auto_confort: 'Confort', mensajeria: 'Entregas',
  },
};

export const RECEIPT_PAYMENT_NAMES: Record<FareLanguage, Record<string, string>> = {
  es: { cash: 'Efectivo', tricicoin: 'TriciCoin', mixed: 'Mixto', corporate: 'Cuenta corporativa', stripe: 'Tarjeta' },
  en: { cash: 'Cash', tricicoin: 'TriciCoin', mixed: 'Mixed', corporate: 'Corporate account', stripe: 'Card' },
  pt: { cash: 'Dinheiro', tricicoin: 'TriciCoin', mixed: 'Misto', corporate: 'Conta corporativa', stripe: 'Cartão' },
};

/** A mixed payment: what came from the wallet and what was cash. */
export interface PaidMixed {
  walletCup: number;
  cashCup: number;
}

/**
 * The two parts of a mixed ride. Null for any other payment. The server splits the fare; a tip
 * always comes out of the wallet (add_tip, 00386), so the two parts add up to the total.
 */
export function paidMixed(ride: {
  payment_method?: string | null;
  wallet_amount_cup?: number | null;
  cash_amount_cup?: number | null;
  tip_amount?: number | null;
}): PaidMixed | null {
  return ride.payment_method === 'mixed' && ride.wallet_amount_cup != null && ride.cash_amount_cup != null
    ? { walletCup: ride.wallet_amount_cup + wholeCup(ride.tip_amount), cashCup: ride.cash_amount_cup }
    : null;
}

const PAID_MIXED: Record<FareLanguage, (wallet: string, cash: string) => string> = {
  es: (wallet, cash) => `${wallet} con TriciCoin + ${cash} en efectivo`,
  en: (wallet, cash) => `${wallet} with TriciCoin + ${cash} in cash`,
  pt: (wallet, cash) => `${wallet} com TriciCoin + ${cash} em dinheiro`,
};

/** "Efectivo", or "Mixto: 750 CUP con TriciCoin + 750 CUP en efectivo". */
export function receiptPayment(language: FareLanguage, method: string, paid?: PaidMixed | null): string {
  // Tropipay was a card payment; only old rides have it.
  const name = RECEIPT_PAYMENT_NAMES[language][method === 'tropipay' ? 'stripe' : method] ?? method;
  return paid ? `${name}: ${PAID_MIXED[language](fareAmount(paid.walletCup), fareAmount(paid.cashCup))}` : name;
}

// ── End of the shared breakdown ──

/**
 * paidMixed, once the server wrote the two parts. Both columns start at 0, so until then the row reads
 * "0 from the balance, 0 in cash" of a fare that was charged. The parts are of the fare, without the tip:
 * unless they add up to it they are not known, and null says so (TG-109).
 */
export function chargedMixed(ride: Parameters<typeof paidMixed>[0] & { final_fare_cup?: number | null }): PaidMixed | null {
  const paid = paidMixed(ride);
  if (!paid || ride.final_fare_cup == null) return null;
  return wholeCup(ride.wallet_amount_cup) + wholeCup(ride.cash_amount_cup) === wholeCup(ride.final_fare_cup) ? paid : null;
}

/** What a price shows: its lines, their sum and the reasons already inside them. */
export interface FareBreakdown {
  kind: RideChargeKind;
  /** Empty when nothing was charged. */
  lines: FareLine[];
  totalCup: number;
  reasons: FareReasons;
}

/** The breakdown of a ride, at any status. The total is always `rideCharge(ride).cup`. */
export function rideFareBreakdown(
  ride: RideChargeInput & FareLinesRide & { surge_multiplier?: number | string | null },
  record: RideFareRecord | null,
): FareBreakdown {
  const charge = rideCharge(ride);
  const priced = charge.kind === 'charged' || charge.kind === 'estimated';
  return {
    kind: charge.kind,
    lines: priced ? rideFareLines(ride, charge.kind === 'charged', record) : [],
    totalCup: charge.cup,
    reasons: priced ? rideFareReasons(ride, record) : { band: null, weather: null, zone: null, minimum: false },
  };
}

/** What a quote's breakdown needs from a FareEstimate. */
export interface QuoteFareInput {
  service_type?: string;
  estimated_fare_cup: number;
  stops_surcharge_cup?: number;
  surge_multiplier?: number | null;
  min_fare_applied?: boolean;
  min_fare_cup?: number;
  pricing_zone_name?: string;
  pricing_band?: { from: string; to: string };
}

/**
 * The same breakdown for a quote. The discounts come from the server (validate_promo_code, the
 * shared-ride terms) and apply to the fare without the stops, which is what they are taken from
 * (00633).
 */
export function quoteFareBreakdown(
  estimate: QuoteFareInput,
  discounts: { promoCup?: number; shareCup?: number } = {},
): FareBreakdown {
  const gross = wholeCup(estimate.estimated_fare_cup);
  const stops = Math.min(wholeCup(estimate.stops_surcharge_cup), gross);
  const trip = gross - stops;
  const promo = Math.min(wholeCup(discounts.promoCup), trip);
  const share = Math.min(wholeCup(discounts.shareCup), trip - promo);
  const lines: FareLine[] = [
    { key: 'trip', cup: trip },
    { key: 'stops', cup: stops },
    { key: 'discount', cup: -promo },
    { key: 'share', cup: -share },
  ];
  const weather = Number(estimate.surge_multiplier);
  return {
    kind: 'estimated',
    lines: lines.filter((line) => line.key === 'trip' || line.cup !== 0),
    totalCup: gross - promo - share,
    reasons: {
      band: estimate.pricing_band ?? null,
      weather: weather > 1 ? weather : null,
      zone: estimate.pricing_zone_name ?? null,
      // The minimum in a Sport Motorbike quote is the moto's, so there only the flag counts.
      minimum: !!estimate.min_fare_applied
        || (estimate.service_type !== 'moto_deportiva' && estimate.min_fare_cup != null && trip <= estimate.min_fare_cup),
    },
  };
}

// ──────────────────────────────────────────────
// What a ride should leave the driver, before it is charged
// ──────────────────────────────────────────────

export interface DriverExpectedFare {
  /** What the passenger will pay: the driver's "Tarifa total" at the end. */
  fareCup: number;
  /** The commission on that fare, rounded as the server rounds it. */
  commissionCup: number;
  /** What the platform should add for a covered discount: fare - commission + subsidy = keeps. */
  subsidyCup: number;
  /** What should be left after the commission. */
  keepsCup: number;
  /** The part of the discount the platform pays the driver back. */
  coveredCup: number;
}

export interface DriverExpectedFareRide extends Pick<FareLinesRide, 'estimated_fare_cup' | 'discount_amount_cup' | 'shared_ride_discount_cup'> {
  promo_code_id?: string | null;
  partner_discount_cup?: number | null;
}

/**
 * The offer and the trip say this until the ride is charged; from then on, driverFare. The server
 * pays the driver back a discount with a promotion code or a partner place (00481, 00560), never the
 * shared-ride one (00347): the same rule as _offer_paid_back_discount_cup (00821). Waiting, a stop or
 * a raise still change it.
 */
export function driverExpectedFare(ride: DriverExpectedFareRide, commissionRate: number): DriverExpectedFare {
  const quoted = wholeCup(ride.estimated_fare_cup);
  const discount = Math.min(wholeCup(ride.discount_amount_cup), quoted);
  const share = Math.min(wholeCup(ride.shared_ride_discount_cup), discount);
  const coveredCup = ride.promo_code_id != null || wholeCup(ride.partner_discount_cup) > 0 ? discount - share : 0;
  const own = quoted - discount + coveredCup;
  const fareCup = quoted - discount;
  const commissionCup = roundLikeServer(fareCup * commissionRate);
  const keepsCup = own - roundLikeServer(own * commissionRate);
  return { fareCup, commissionCup, subsidyCup: Math.max(0, keepsCup - (fareCup - commissionCup)), keepsCup, coveredCup };
}

/**
 * The currency a driver reads a ride's amounts in: the one it reaches them in. TriciCoin on a ride
 * paid with TriciCoin, split or not, and on one a company pays, because both go to the driver's
 * TriciCoin balance (Eduardo, 2026-12-25). CUP on any other. Cash to collect is always CUP. The push
 * of the offer says it too, from the database (_ride_amount_text, 00821): change the two together.
 */
export function driverRideUnit(ride: { payment_method?: string | null }): string {
  return ride.payment_method === 'tricicoin' || ride.payment_method === 'corporate' ? TRICICOIN_NAME : 'CUP';
}

/** "2,500 TriciCoin" on a TriciCoin or company ride, "2,500 CUP" on any other. */
export function driverRideAmount(ride: { payment_method?: string | null }, cup: number): string {
  return fareAmount(cup, driverRideUnit(ride));
}

// ──────────────────────────────────────────────
// Tip suggestions (percentage of fare)
// ──────────────────────────────────────────────

/**
 * Suggested tip presets, as a percentage of the ride fare. Rendered as
 * chips in the post-ride tip UI (rider mobile + web). Single source of
 * truth so mobile and web always offer the same amounts.
 */
export const TIP_PERCENT_OPTIONS = [10, 15, 20] as const;

/**
 * Tip amount in whole TRC for a given fare and percentage. Since
 * 1 TRC = 1 CUP, the fare is in CUP and the result is in CUP/TRC.
 *
 * Returns 0 for any non-positive or non-finite input so a chip never
 * renders a bogus amount (e.g. before the fare has loaded).
 *
 *   tipAmountForPercent(2200, 15) → 330
 *   tipAmountForPercent(1000, 10) → 100
 *   tipAmountForPercent(0, 15)    → 0
 */
export function tipAmountForPercent(fareCup: number, pct: number): number {
  if (!Number.isFinite(fareCup) || !Number.isFinite(pct)) return 0;
  if (fareCup <= 0 || pct <= 0) return 0;
  return Math.round((fareCup * pct) / 100);
}
