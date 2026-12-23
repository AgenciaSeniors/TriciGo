// DUPLICATE of the shared part of packages/utils/src/farePresentation.ts: Edge Functions run on
// Deno and cannot import that package. Change both; fare-breakdown.test.ts compares the two texts.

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
