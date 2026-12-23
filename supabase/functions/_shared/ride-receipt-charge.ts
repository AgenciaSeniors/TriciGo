// ============================================================
// TriciGo — the price of the automatic ride receipt (TG-36, 00814)
//
// trg_send_ride_receipt_at_commit sends the e-mail template `ride_receipt` with `charge`: what the
// database recorded about the ride's price (its amounts, its pricing snapshots and its stops). This
// turns it into the lines the template prints, with the code the receipt button, the app, the web
// and the PDF use (fare-breakdown.ts), so an e-mail cannot say another sum.
//
// Without `charge` (a ride older than its snapshots, a breakdown the database could not read, or a
// payload of before 00814) the data goes through as it came, and the template says the charge and
// the total without a breakdown. The same if `charge` is not whole or its lines do not add up to
// what was charged: a receipt never invents a line and never prints a 0 for something unread.
// ============================================================

import { cubaTimeZone } from './cuba-time.ts';
import {
  paidMixed,
  rideFareLines,
  rideFareReasons,
  rideFareRecord,
  type FareLinesRide,
  type FareSnapshotRow,
} from './fare-breakdown.ts';

interface ChargedRide extends FareLinesRide {
  created_at: string;
  is_scheduled: boolean;
  scheduled_at: string | null;
  surge_multiplier: number | string | null;
  payment_method: string;
  wallet_amount_cup: number | null;
  cash_amount_cup: number | null;
}

interface RideCharge {
  ride: ChargedRide;
  snapshots: FareSnapshotRow[];
  stops: string[];
}

function isCharge(value: unknown): value is RideCharge {
  const charge = value as Partial<RideCharge> | null | undefined;
  return typeof charge?.ride === 'object' && charge.ride !== null
    && typeof charge.ride.final_fare_cup === 'number'
    && typeof charge.ride.estimated_fare_cup === 'number'
    && Array.isArray(charge.snapshots) && charge.snapshots.some((row) => row?.snapshot_type === 'estimate')
    && Array.isArray(charge.stops);
}

/** Cuba's clock when a ride for now was booked, "HH:MM". Null for a ride booked for later. */
function bookedAt(ride: ChargedRide): string | null {
  const at = new Date(ride.created_at);
  if (ride.is_scheduled || ride.scheduled_at || Number.isNaN(at.getTime())) return null;
  return at.toLocaleTimeString('en-GB', { timeZone: cubaTimeZone(at), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/** The data of a `ride_receipt` e-mail, with `charge` turned into the lines of the price. */
export function withRideCharge(data: Record<string, unknown>): Record<string, unknown> {
  const { charge, ...rest } = data;
  try {
    return isCharge(charge) ? explained(rest, charge) : rest;
  } catch (err) {
    // The database does not send it again: the total alone is better than no receipt.
    console.error('[ride-receipt-charge] no breakdown:', String(err));
    return rest;
  }
}

function explained(rest: Record<string, unknown>, charge: RideCharge): Record<string, unknown> {
  const { ride, snapshots, stops } = charge;

  const record = rideFareRecord({
    snapshots,
    raiseCup: ride.fare_raise_cup,
    hasStops: stops.length > 0,
    bookedAt: bookedAt(ride),
  });
  const lines = rideFareLines(ride, true, record);
  const total = Number(rest.final_fare) + Number(rest.tip_amount ?? 0);
  if (lines.reduce((sum, line) => sum + line.cup, 0) !== total) return rest;

  return {
    ...rest,
    fare: { lines, reasons: rideFareReasons(ride, record) },
    paid: paidMixed(ride),
    stops: stops.filter((address) => typeof address === 'string' && address.trim() !== ''),
  };
}
