/**
 * TG-36: one ride of each kind, as the server stores it, with the lines a person has to read.
 *
 * Every place that shows a price (booking, end of the ride, detail, history, PDF, e-mail, driver)
 * is tested with these same rides, so all of them say the same words and the same amounts. The
 * rows follow the server: complete_ride_and_pay (00744 body) charges (estimate - discount) + wait,
 * the estimate snapshot keeps the price before the stops (00386/00708), the zone minimum (00725)
 * and the time band. The expected lines are written by hand, never taken from the code under test.
 */

export interface FareRideRow {
  id: string;
  customer_id: string;
  driver_id: string | null;
  service_type: string;
  ride_mode: 'passenger' | 'cargo';
  status: 'completed' | 'canceled';
  payment_method: 'cash' | 'tricicoin' | 'mixed' | 'corporate';
  corporate_account_id: string | null;
  pickup_address: string;
  dropoff_address: string;
  created_at: string;
  completed_at: string | null;
  canceled_at: string | null;
  is_scheduled: boolean;
  scheduled_at: string | null;
  scheduled_notified: boolean;
  estimated_fare_cup: number;
  estimated_fare_trc: number;
  final_fare_cup: number | null;
  final_fare_trc: number | null;
  discount_amount_cup: number;
  promo_code_id: string | null;
  partner_discount_cup: number;
  shared_ride_discount_cup: number;
  fare_raise_cup: number;
  fare_raise_pct: number;
  wait_time_charge_cup: number;
  wait_time_minutes: number;
  tip_amount: number;
  surge_multiplier: number;
  wallet_ratio: number | null;
  wallet_amount_cup: number | null;
  cash_amount_cup: number | null;
  cancellation_fee_cup: number;
  exchange_rate_usd_cup: number;
  is_split: boolean;
  estimated_distance_m: number;
  estimated_duration_s: number;
  actual_distance_m: number | null;
  actual_duration_s: number | null;
}

export interface FareRideSnapshot {
  snapshot_type: 'estimate' | 'final';
  subtotal: number;
  total: number;
  surge_multiplier: number;
  commission_rate: number;
  commission_amount: number;
  pre_waypoints_total: number | null;
  zone_min_fare: number | null;
  corporate_commission_rate: number | null;
  default_commission_rate_snapshot: number;
  zone: { name: string } | null;
  rule: { time_window_start: string; time_window_end: string } | null;
  created_at: string;
}

/** A line as a person reads it: the words in Spanish and the amount. */
export type ReadLine = [label: string, amount: string];

export interface FareRideCase {
  name: string;
  ride: FareRideRow;
  snapshots: FareRideSnapshot[];
  stops: { address: string; sort_order: number }[];
  /** What the rider reads, in order. Empty when nothing was charged. */
  lines: ReadLine[];
  /** "Total cobrado", or null when nothing was charged. */
  total: string | null;
  /** Why, in the order it is said. */
  reasons: string[];
  /** What the driver reads after the fare. Null for a ride nobody completed. */
  driver: { fare: string; commission: ReadLine; tip: string | null; subsidyCup: number; keeps: string } | null;
}

export const FARE_RIDER_ID = '11111111-1111-4111-8111-111111111111';
export const FARE_DRIVER_PROFILE_ID = '22222222-2222-4222-8222-222222222222';
export const FARE_DRIVER_USER_ID = '33333333-3333-4333-8333-333333333333';
const COMPANY_ID = '44444444-4444-4444-8444-444444444444';

const AIRPORT = { name: 'Aeropuerto José Martí' };
const BANDS = {
  earlyMorning: { time_window_start: '00:00:00', time_window_end: '06:00:00' },
  morning: { time_window_start: '06:00:00', time_window_end: '12:00:00' },
  afternoon: { time_window_start: '12:00:00', time_window_end: '18:00:00' },
  evening: { time_window_start: '18:00:00', time_window_end: '00:00:00' },
};

let count = 0;
function rideId(): string {
  count += 1;
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(count).padStart(12, '0')}`;
}

/** 10:30 in Cuba (UTC-4 since 2026-11-01). */
const MORNING = '2026-12-20T14:30:00+00:00';

function ride(over: Partial<FareRideRow> & Pick<FareRideRow, 'estimated_fare_cup'>): FareRideRow {
  const finalFare = over.final_fare_cup === undefined ? over.estimated_fare_cup : over.final_fare_cup;
  return {
    id: rideId(),
    customer_id: FARE_RIDER_ID,
    driver_id: FARE_DRIVER_PROFILE_ID,
    service_type: 'moto_standard',
    ride_mode: 'passenger',
    status: 'completed',
    payment_method: 'cash',
    corporate_account_id: null,
    pickup_address: 'Calle 23 e/ L y M, Plaza de la Revolución, La Habana',
    dropoff_address: 'Hotel Nacional, Calle O, La Habana',
    created_at: MORNING,
    completed_at: '2026-12-20T15:05:00+00:00',
    canceled_at: null,
    is_scheduled: false,
    scheduled_at: null,
    scheduled_notified: false,
    estimated_fare_trc: over.estimated_fare_cup,
    discount_amount_cup: 0,
    // A discount that is not the shared-ride one comes from a promotion.
    promo_code_id: (over.discount_amount_cup ?? 0) > (over.shared_ride_discount_cup ?? 0) ? 'a1000000-0000-0000-0000-000000000001' : null,
    partner_discount_cup: 0,
    shared_ride_discount_cup: 0,
    fare_raise_cup: 0,
    fare_raise_pct: 0,
    wait_time_charge_cup: 0,
    wait_time_minutes: 0,
    tip_amount: 0,
    surge_multiplier: 1,
    wallet_ratio: null,
    wallet_amount_cup: null,
    cash_amount_cup: null,
    cancellation_fee_cup: 0,
    exchange_rate_usd_cup: 980,
    is_split: false,
    estimated_distance_m: 5200,
    estimated_duration_s: 900,
    actual_distance_m: 5400,
    actual_duration_s: 960,
    ...over,
    final_fare_cup: finalFare,
    final_fare_trc: finalFare,
  };
}

/** The two rows complete_ride_and_pay leaves: the estimate and the final one. */
function snapshots(
  r: FareRideRow,
  over: Partial<FareRideSnapshot> & { commission?: number; finalCorporateRate?: number } = {},
): FareRideSnapshot[] {
  const { commission, finalCorporateRate, ...estimate } = over;
  const base: FareRideSnapshot = {
    snapshot_type: 'estimate',
    subtotal: r.estimated_fare_cup,
    total: r.estimated_fare_cup,
    surge_multiplier: r.surge_multiplier,
    commission_rate: 0.15,
    commission_amount: Math.round(r.estimated_fare_cup * 0.15),
    pre_waypoints_total: null,
    zone_min_fare: null,
    corporate_commission_rate: null,
    default_commission_rate_snapshot: 0.15,
    zone: null,
    rule: BANDS.morning,
    created_at: r.created_at,
    ...estimate,
  };
  if (r.final_fare_cup == null) return [base];
  return [
    base,
    {
      ...base,
      snapshot_type: 'final',
      total: r.final_fare_cup,
      commission_rate: finalCorporateRate ?? 0.15,
      commission_amount: commission ?? Math.round(r.final_fare_cup * 0.15),
      corporate_commission_rate: finalCorporateRate ?? null,
      // The final row never carries these (00744 body).
      pre_waypoints_total: null,
      zone_min_fare: null,
      zone: null,
      created_at: r.completed_at ?? r.created_at,
    },
  ];
}

const earlyMorning = ride({ estimated_fare_cup: 2460, created_at: '2026-12-20T07:30:00+00:00', completed_at: '2026-12-20T08:00:00+00:00' });
const toAirport = ride({
  estimated_fare_cup: 24500, service_type: 'auto_standard', dropoff_address: 'Terminal 3, Aeropuerto José Martí, La Habana',
});
const fromAirport = ride({
  estimated_fare_cup: 29400, final_fare_cup: 29691, service_type: 'auto_confort', wait_time_minutes: 8, wait_time_charge_cup: 291,
  pickup_address: 'Terminal 3, Aeropuerto José Martí, La Habana', payment_method: 'tricicoin',
});
const withStop = ride({ estimated_fare_cup: 9000, service_type: 'auto_standard' });
const withPromotion = ride({ estimated_fare_cup: 2000, final_fare_cup: 1500, discount_amount_cup: 500, payment_method: 'tricicoin' });
const mixed = ride({
  estimated_fare_cup: 2000, final_fare_cup: 1500, discount_amount_cup: 500, payment_method: 'mixed', tip_amount: 200,
  wallet_ratio: 0.5, wallet_amount_cup: 750, cash_amount_cup: 750,
});
const shared = ride({
  estimated_fare_cup: 2200, final_fare_cup: 1738, discount_amount_cup: 462, shared_ride_discount_cup: 462, service_type: 'triciclo_basico',
});
const raised = ride({ estimated_fare_cup: 2520, fare_raise_cup: 420, fare_raise_pct: 20 });
const badWeather = ride({ estimated_fare_cup: 4165, surge_multiplier: 1.7, created_at: '2026-12-20T23:10:00+00:00', completed_at: '2026-12-20T23:50:00+00:00' });
const company = ride({
  estimated_fare_cup: 4000, final_fare_cup: 3800, payment_method: 'corporate', corporate_account_id: COMPANY_ID, service_type: 'auto_standard',
});
const everything = ride({
  estimated_fare_cup: 7200, final_fare_cup: 6400, discount_amount_cup: 1000, fare_raise_cup: 1200, fare_raise_pct: 20,
  wait_time_minutes: 7, wait_time_charge_cup: 200, tip_amount: 640, surge_multiplier: 1.3, payment_method: 'tricicoin', service_type: 'auto_standard',
});
const canceled = ride({
  estimated_fare_cup: 6384, final_fare_cup: null, status: 'canceled', completed_at: null, canceled_at: '2026-12-20T14:33:00+00:00',
  driver_id: null, actual_distance_m: null, actual_duration_s: null,
});
const scheduled = ride({
  estimated_fare_cup: 2460, is_scheduled: true, scheduled_at: '2026-12-21T07:30:00+00:00', scheduled_notified: true,
  completed_at: '2026-12-21T08:00:00+00:00',
});
const beforeSnapshots = ride({ estimated_fare_cup: 3000, final_fare_cup: 1440, created_at: '2026-05-10T14:30:00+00:00', completed_at: '2026-05-10T15:05:00+00:00' });

export const FARE_RIDES: FareRideCase[] = [
  {
    name: 'early morning, in cash',
    ride: earlyMorning,
    snapshots: snapshots(earlyMorning, { rule: BANDS.earlyMorning }),
    stops: [],
    lines: [['Tarifa del viaje', '2,460 CUP']],
    total: '2,460 CUP',
    reasons: ['Precio de la franja de 00:00 a 06:00 (hora de Cuba)'],
    driver: { fare: '2,460 CUP', commission: ['Comisión plataforma (15%)', '-369 CUP'], tip: null, subsidyCup: 0, keeps: '2,091 CUP' },
  },
  {
    name: 'to the airport',
    ride: toAirport,
    snapshots: snapshots(toAirport, { zone_min_fare: 24500, zone: AIRPORT }),
    stops: [],
    lines: [['Tarifa del viaje', '24,500 CUP']],
    total: '24,500 CUP',
    reasons: ['Tarifa mínima de zona: Aeropuerto José Martí', 'Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '24,500 CUP', commission: ['Comisión plataforma (15%)', '-3,675 CUP'], tip: null, subsidyCup: 0, keeps: '20,825 CUP' },
  },
  {
    name: 'from the airport, with waiting',
    ride: fromAirport,
    snapshots: snapshots(fromAirport, { zone_min_fare: 29400, zone: AIRPORT }),
    stops: [],
    lines: [['Tarifa del viaje', '29,400 CUP'], ['Cargo por espera (8 min)', '+291 CUP']],
    total: '29,691 CUP',
    reasons: ['Tarifa mínima de zona: Aeropuerto José Martí', 'Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '29,691 CUP', commission: ['Comisión plataforma (15%)', '-4,454 CUP'], tip: null, subsidyCup: 0, keeps: '25,237 CUP' },
  },
  {
    // The zone minimum is recorded for every ride that crosses the zone: here it is not the fare.
    name: 'with a stop, crossing the airport zone above its minimum',
    ride: withStop,
    snapshots: snapshots(withStop, { pre_waypoints_total: 7484, zone_min_fare: 5000, zone: AIRPORT }),
    stops: [{ address: 'Plaza de la Revolución, La Habana', sort_order: 1 }],
    lines: [['Tarifa del viaje', '7,484 CUP'], ['Recargo por paradas', '+1,516 CUP']],
    total: '9,000 CUP',
    reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '9,000 CUP', commission: ['Comisión plataforma (15%)', '-1,350 CUP'], tip: null, subsidyCup: 0, keeps: '7,650 CUP' },
  },
  {
    name: 'with a promotion, in TriciCoin',
    ride: withPromotion,
    snapshots: snapshots(withPromotion),
    stops: [],
    lines: [['Tarifa del viaje', '2,000 CUP'], ['Descuento', '-500 CUP']],
    total: '1,500 CUP',
    reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '1,500 CUP', commission: ['Comisión plataforma (15%)', '-225 CUP'], tip: null, subsidyCup: 425, keeps: '1,700 CUP' },
  },
  {
    // The tip comes out of the wallet: 750 + 200 with TriciCoin, 750 in cash.
    name: 'mixed payment with a promotion and a tip',
    ride: mixed,
    snapshots: snapshots(mixed),
    stops: [],
    lines: [['Tarifa del viaje', '2,000 CUP'], ['Descuento', '-500 CUP'], ['Propina', '+200 CUP']],
    total: '1,700 CUP',
    reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '1,500 CUP', commission: ['Comisión plataforma (15%)', '-225 CUP'], tip: '+200 CUP', subsidyCup: 425, keeps: '1,900 CUP' },
  },
  {
    name: 'shared ride',
    ride: shared,
    snapshots: snapshots(shared),
    stops: [],
    lines: [['Tarifa del viaje', '2,200 CUP'], ['Descuento por compartir el viaje', '-462 CUP']],
    total: '1,738 CUP',
    reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '1,738 CUP', commission: ['Comisión plataforma (15%)', '-261 CUP'], tip: null, subsidyCup: 0, keeps: '1,477 CUP' },
  },
  {
    name: 'with a raised offer',
    ride: raised,
    snapshots: snapshots(raised),
    stops: [],
    lines: [['Tarifa del viaje', '2,100 CUP'], ['Aumento de la oferta (+20 %)', '+420 CUP']],
    total: '2,520 CUP',
    reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '2,520 CUP', commission: ['Comisión plataforma (15%)', '-378 CUP'], tip: null, subsidyCup: 0, keeps: '2,142 CUP' },
  },
  {
    name: 'in bad weather, in the evening',
    ride: badWeather,
    snapshots: snapshots(badWeather, { rule: BANDS.evening }),
    stops: [],
    lines: [['Tarifa del viaje', '4,165 CUP']],
    total: '4,165 CUP',
    reasons: ['Incluye ×1.7 por mal tiempo', 'Precio de la franja de 18:00 a 00:00 (hora de Cuba)'],
    driver: { fare: '4,165 CUP', commission: ['Comisión plataforma (15%)', '-625 CUP'], tip: null, subsidyCup: 0, keeps: '3,540 CUP' },
  },
  {
    // 4,000: the driver keeps 3,400 and the company pays 10 % instead of 15 %.
    name: 'paid by a company with a lower commission',
    ride: company,
    snapshots: snapshots(company, { finalCorporateRate: 0.1, commission: 400 }),
    stops: [],
    lines: [['Tarifa del viaje', '4,000 CUP'], ['Ajuste por tarifa de empresa', '-200 CUP']],
    total: '3,800 CUP',
    reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '3,800 CUP', commission: ['Comisión plataforma (10%)', '-400 CUP'], tip: null, subsidyCup: 0, keeps: '3,400 CUP' },
  },
  {
    name: 'stop, raise, promotion, waiting, weather and tip',
    ride: everything,
    snapshots: snapshots(everything, { pre_waypoints_total: 5000 }),
    stops: [{ address: 'Plaza de la Revolución, La Habana', sort_order: 1 }],
    lines: [
      ['Tarifa del viaje', '5,000 CUP'],
      ['Recargo por paradas', '+1,000 CUP'],
      ['Aumento de la oferta (+20 %)', '+1,200 CUP'],
      ['Descuento', '-1,000 CUP'],
      ['Cargo por espera (7 min)', '+200 CUP'],
      ['Propina', '+640 CUP'],
    ],
    total: '7,040 CUP',
    reasons: ['Incluye ×1.3 por mal tiempo', 'Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    driver: { fare: '6,400 CUP', commission: ['Comisión plataforma (15%)', '-960 CUP'], tip: '+640 CUP', subsidyCup: 850, keeps: '6,930 CUP' },
  },
  {
    name: 'canceled before a driver took it',
    ride: canceled,
    snapshots: snapshots(canceled),
    stops: [],
    lines: [],
    total: null,
    reasons: [],
    driver: null,
  },
  {
    // The snapshot has the band of the booking (10:30), not of the ride (03:30): it is not said.
    name: 'scheduled for the early morning',
    ride: scheduled,
    snapshots: snapshots(scheduled),
    stops: [],
    lines: [['Tarifa del viaje', '2,460 CUP']],
    total: '2,460 CUP',
    reasons: [],
    driver: { fare: '2,460 CUP', commission: ['Comisión plataforma (15%)', '-369 CUP'], tip: null, subsidyCup: 0, keeps: '2,091 CUP' },
  },
  {
    // Before 2026-05-23 the fare was worked out again at the end, below the estimate.
    name: 'from before the price was kept',
    ride: beforeSnapshots,
    snapshots: snapshots(beforeSnapshots).filter((s) => s.snapshot_type === 'final').map((s) => ({ ...s, subtotal: 1440, rule: null })),
    stops: [],
    lines: [['Tarifa del viaje', '1,440 CUP']],
    total: '1,440 CUP',
    reasons: [],
    driver: { fare: '1,440 CUP', commission: ['Comisión plataforma (15%)', '-216 CUP'], tip: null, subsidyCup: 0, keeps: '1,224 CUP' },
  },
];

/** The rides somebody paid: the ones with a receipt. */
export const PAID_FARE_RIDES = FARE_RIDES.filter((c) => c.total !== null);

/** Adds up what a person reads: "7,484 CUP", "+1,516 CUP", "-299 CUP". */
export function sumRead(lines: readonly ReadLine[]): number {
  return lines.reduce((sum, [, amount]) => sum + readCup(amount), 0);
}

export function readCup(amount: string): number {
  const m = /^([+\-−]?)\s*([\d,]+) (?:CUP|TriciCoin)$/.exec(amount.trim());
  if (!m) throw new Error(`not an amount: "${amount}"`);
  return (m[1] === '-' || m[1] === '−' ? -1 : 1) * Number(m[2]!.replace(/,/g, ''));
}
