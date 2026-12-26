// TG-129: the "desde" prices of the public service pages.
//
// "Desde" is the band's lower bound: what calculateBaseFare gives with zero
// distance and zero duration (the greater of the base and the band minimum).
// It is never a route quote. A visitor sees an estimate for a real trip in the
// app, and booking re-quotes it on the server.
//
// Every number comes from the input rows (service_type_configs and the
// citywide pricing_rules). A vehicle whose rows do not describe exactly the
// four Cuban bands, every day, with valid amounts, shows no number at all:
// the app falls back to service_type_configs when no rule matches, but a
// missing or overlapping band is a data error, and a guessed price is worse
// than none (R4 of the plan review).
//
// The airport pages show the price of a trip measured beforehand instead, with
// the same rows and the airport minimum (buildRouteFares).

import { calculateBaseFare } from '@tricigo/utils/fareCalculator';
import { formatCUP } from '@tricigo/utils/currency';
import es from '@tricigo/i18n/locales/es/web.json';

export const PUBLIC_FARE_TEXT = es.public_fares;
export const AIRPORT_FARE_TEXT = es.airport_fares;

/** The four bands every vehicle has, in Cuban time, start inclusive and end exclusive. */
export const BANDS = [
  { start: '00:00', end: '06:00' },
  { start: '06:00', end: '12:00' },
  { start: '12:00', end: '18:00' },
  { start: '18:00', end: '00:00' },
] as const;

/** The vehicles each service page prices. Delivery uses the vehicles a package can ride in. */
const SERVICE_VEHICLES: Record<string, string[]> = {
  moto: ['moto_standard'],
  triciclo: ['triciclo_basico'],
  auto: ['auto_standard', 'auto_confort'],
  mensajeria: ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'],
};

export function vehiclesForService(serviceSlug: string): string[] {
  return SERVICE_VEHICLES[serviceSlug] ?? [];
}

/** The vehicles a general transport page prices (hub, provinces, cities): every passenger vehicle. */
export const PLACE_PAGE_VEHICLES: readonly string[] = ['moto_standard', 'triciclo_basico', 'auto_standard', 'auto_confort'];

export interface FareConfigRow {
  slug: string;
  min_fare_cup: number | null;
  free_wait_minutes: number | null;
  per_wait_minute_rate_cup: number | null;
}

export interface FareRuleRow {
  service_type: string;
  time_window_start: string | null;
  time_window_end: string | null;
  day_of_week: number[] | null;
  base_fare_cup: number | null;
  per_km_rate_cup: number | null;
  per_minute_rate_cup: number | null;
  min_fare_cup: number | null;
  per_wait_minute_rate_cup: number | null;
}

/** One row of get_zone_fare_minimums (00725): the minimum of a vehicle for trips into or out of a zone. */
export interface ZoneMinimumRow {
  service_type: string;
  min_fare_cup: number;
  zone_name: string;
}

export interface VehicleFares {
  slug: string;
  freeWaitMinutes: number | null;
  bands: { start: string; end: string; fromCup: number }[];
}

export interface FareTable {
  vehicles: VehicleFares[];
}

/** "HH:MM" from "HH:MM" or "HH:MM:00". Any other shape (seconds that are not zero, a fraction) is null. */
function minutePrecision(time: string | null): string | null {
  if (!time) return null;
  const m = /^(\d{2}):(\d{2})(?::00(?:\.0+)?)?$/.exec(time.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

function isAmount(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

function allDays(days: number[] | null): boolean {
  if (!days || days.length === 0) return true;
  return [0, 1, 2, 3, 4, 5, 6].every((d) => days.includes(d));
}

/** The road of a trip, measured beforehand. */
export interface FareTrip {
  metres: number;
  seconds: number;
}

/** What get_zone_fare_minimums answered for one trip. With `read` false the minimum is not known. */
export interface ZoneRead {
  rows: ZoneMinimumRow[];
  read: boolean;
}

type Stop = readonly [latitude: number, longitude: number];

/** The key of a trip from the airport in PublicFaresData.tripMinimums: where it ends. */
export const tripKey = (stop: Stop): string => stop.join(',');

/**
 * The price of a measured trip as the page says it. It is an approximation, so it goes to the
 * nearest 50 CUP. The minimum is known to the peso: it stays as it is, and nothing goes under it.
 */
function approximatePrice(fare: number, minimum: number): number {
  return fare <= minimum ? minimum : Math.max(minimum, Math.round(fare / 50) * 50);
}

/** The price by band: its lower bound, or the approximate one of `trip` with `zoneMinimum` as the floor. */
function vehicleFares(config: FareConfigRow, rules: FareRuleRow[], trip?: FareTrip, zoneMinimum = 0): VehicleFares | null {
  if (!isAmount(config.min_fare_cup)) return null;
  const byBand = new Map<number, FareRuleRow>();
  for (const rule of rules) {
    const start = minutePrecision(rule.time_window_start);
    const end = minutePrecision(rule.time_window_end);
    const index = BANDS.findIndex((b) => b.start === start && b.end === end);
    // A rule that is not exactly one band overlaps or leaves a gap.
    if (index < 0 || byBand.has(index) || !allDays(rule.day_of_week)) return null;
    byBand.set(index, rule);
  }
  if (byBand.size !== BANDS.length) return null;

  const bands: VehicleFares['bands'] = [];
  for (let i = 0; i < BANDS.length; i++) {
    const rule = byBand.get(i)!;
    const { base_fare_cup: base, per_km_rate_cup: km, per_minute_rate_cup: min, min_fare_cup: floor } = rule;
    if (!isAmount(base) || !isAmount(km) || !isAmount(min) || !isAmount(floor)) return null;
    // The server's floor is the configuration minimum. A band below it is inconsistent.
    if (config.min_fare_cup > floor) return null;
    const minimumFare = Math.max(floor, zoneMinimum);
    const { fare } = calculateBaseFare({
      baseFare: base,
      perKmRate: km,
      perMinRate: min,
      minimumFare,
      distanceKm: (trip?.metres ?? 0) / 1000,
      durationMin: (trip?.seconds ?? 0) / 60,
    });
    bands.push({ ...BANDS[i], fromCup: trip ? approximatePrice(fare, minimumFare) : fare });
  }
  const free = config.free_wait_minutes;
  return { slug: config.slug, freeWaitMinutes: isAmount(free) && Number.isInteger(free) ? free : null, bands };
}

/** The prices of `vehicles`, in that order. A vehicle without an active configuration row is left out. */
export function buildFareTable(
  vehicles: string[],
  configs: FareConfigRow[],
  rules: FareRuleRow[],
  route?: { trip: FareTrip; zoneMinimums: ZoneMinimumRow[] },
): FareTable {
  const out: VehicleFares[] = [];
  for (const slug of vehicles) {
    const config = configs.filter((c) => c.slug === slug);
    if (config.length !== 1) continue;
    const fares = vehicleFares(
      config[0],
      rules.filter((r) => r.service_type === slug),
      route?.trip,
      // Two rows for one vehicle: the higher one is the floor.
      Math.max(0, ...(route?.zoneMinimums ?? []).filter((z) => z.service_type === slug).map((z) => z.min_fare_cup)),
    );
    if (fares) out.push(fares);
  }
  return { vehicles: out };
}

/** The airport pages price the cars: they have room for the luggage, and the zone minimum is theirs. */
export const AIRPORT_VEHICLES: readonly string[] = ['auto_standard', 'auto_confort'];

export interface RouteFares {
  vehicles: string[];
  /** Consecutive bands with the same prices are one row; the amounts go in the order of `vehicles`. */
  rows: { start: string; end: string; amounts: number[] }[];
}

/**
 * The prices of a trip from the airport, or null when they are not known for certain. The minimum
 * is the one of this trip: the server looks at both ends, and the destination can have its own.
 */
export function buildRouteFares(
  data: { configs: FareConfigRow[]; rules: FareRuleRow[]; tripMinimums: Record<string, ZoneRead> },
  trip: FareTrip & { stop: Stop },
): RouteFares | null {
  const zone = data.tripMinimums[tripKey(trip.stop)];
  if (!zone?.read) return null;
  const { vehicles } = buildFareTable([...AIRPORT_VEHICLES], data.configs, data.rules, { trip, zoneMinimums: zone.rows });
  if (vehicles.length === 0) return null;
  const rows: RouteFares['rows'] = [];
  BANDS.forEach(({ start, end }, i) => {
    const amounts = vehicles.map((v) => v.bands[i]!.fromCup);
    const last = rows[rows.length - 1];
    if (last && last.amounts.every((amount, j) => amount === amounts[j])) last.end = end;
    else rows.push({ start, end, amounts });
  });
  return { vehicles: vehicles.map((v) => v.slug), rows };
}

/** "Auto: 24,250 CUP", or "Auto: 24,250 a 26,850 CUP, según la hora": one short line on a phone. */
export function routePriceLine(fares: RouteFares): string {
  const amounts = fares.rows.map((r) => r.amounts[0]!);
  const low = Math.min(...amounts);
  const high = Math.max(...amounts);
  const vehicle = vehicleLabel(fares.vehicles[0]!);
  return low === high
    ? fill(AIRPORT_FARE_TEXT.one_price, { vehicle, amount: formatCUP(low) })
    : fill(AIRPORT_FARE_TEXT.price_range, { vehicle, low: low.toLocaleString('es-CU'), high: formatCUP(high) });
}

/** The band (0 to 3) that a Cuban wall-clock time "HH:MM" or "HH:MM:SS" falls in. */
export function bandIndexAt(time: string): number {
  const hhmm = time.slice(0, 5);
  for (let i = 0; i < BANDS.length; i++) {
    const { start, end } = BANDS[i];
    const inside = start < end ? hhmm >= start && hhmm < end : hhmm >= start || hhmm < end;
    if (inside) return i;
  }
  return -1;
}

/** What a wait costs, as the server counts it (_wait_charge_for, 00660). Used to check the rule the page explains. */
export function publicWaitCharge(waitSeconds: number, freeMinutes: number, ratePerMinute: number, maxBillable: number): number {
  const minutes = Math.max(0, Math.floor(waitSeconds / 60));
  const billable = Math.min(Math.max(0, minutes - freeMinutes), Math.max(0, maxBillable));
  return billable * ratePerMinute;
}

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(values[k] ?? ''));

/**
 * The waiting rule, never an amount. `freeMinutes` holds each shown vehicle's
 * free minutes; when they differ or are unknown, no count is given. `cap` is
 * max_billable_wait_minutes, or null when it could not be read (R3).
 */
export function waitNotice(freeMinutes: (number | null)[], cap: number | null): string {
  const t = PUBLIC_FARE_TEXT;
  const distinct = [...new Set(freeMinutes)];
  const free = distinct.length === 1 ? distinct[0] : null;
  const first =
    free === null
      ? t.wait_unknown
      : free === 0
        ? t.wait_none
        : free === 1
          ? t.wait_free_single_minute
          : fill(t.wait_free_minutes, { minutes: free });
  const tail = cap !== null && Number.isInteger(cap) && cap > 0 ? fill(t.wait_cap, { minutes: cap }) : t.wait_cap_unknown;
  return first + tail;
}

export function bandLabel(band: { start: string; end: string }): string {
  return fill(PUBLIC_FARE_TEXT.band, band);
}

/** The hours of a row of buildRouteFares. */
export function routeBandLabel(row: { start: string; end: string }): string {
  return row.start === row.end ? AIRPORT_FARE_TEXT.any_time : bandLabel(row);
}

export function routeFareIntro(place: string): string {
  return fill(AIRPORT_FARE_TEXT.intro, { place });
}

export function fromLabel(amountCup: number): string {
  return fill(PUBLIC_FARE_TEXT.from, { amount: formatCUP(amountCup) });
}

export function vehicleLabel(slug: string): string {
  return (PUBLIC_FARE_TEXT as Record<string, string>)[`vehicle_${slug}`] ?? slug;
}

/**
 * One sentence per zone, naming the minimum of each vehicle of the block that
 * has one, in the block's order: "Viajes desde o hacia <zona>: Auto desde X,
 * Confort desde Y." Nothing when no row matches a shown vehicle.
 */
export function zoneMinimumNotes(vehicles: string[], rows: ZoneMinimumRow[]): string[] {
  const t = PUBLIC_FARE_TEXT;
  const zones = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (!vehicles.includes(row.service_type)) continue;
    const byVehicle = zones.get(row.zone_name) ?? new Map<string, number>();
    // Two rows for one vehicle and zone: the higher one is the floor.
    byVehicle.set(row.service_type, Math.max(byVehicle.get(row.service_type) ?? 0, row.min_fare_cup));
    zones.set(row.zone_name, byVehicle);
  }
  const notes: string[] = [];
  for (const [zone, byVehicle] of zones) {
    const prices = vehicles
      .filter((v) => byVehicle.has(v))
      .map((v) => fill(t.zone_minimum_item, { vehicle: vehicleLabel(v), amount: formatCUP(byVehicle.get(v)!) }));
    notes.push(fill(t.zone_minimum, { zone, prices: prices.join(', ') }));
  }
  return notes;
}
