import type { PaymentMethod } from '@tricigo/types';
import { havanaDayRangeUtc } from '@tricigo/utils';

/** Escape special characters for PostgreSQL ILIKE patterns. */
export function escapeLikePattern(pattern: string): string {
  return pattern.replace(/[%_\\]/g, '\\$&');
}

/**
 * A value for a PostgREST `or=(...)` filter, between double quotes so a comma, a parenthesis or a
 * dot in it stays part of the value. Inside the quotes PostgREST reads `\x` as `x`, so backslashes
 * (the LIKE escapes) and quotes are escaped once more.
 */
export function postgrestQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * What the drivers list search looks for. A text made only of digits and the signs a phone number
 * is written with (spaces, +, -, dots, parentheses), with 3 digits or more, is a phone: it matches
 * the digits anywhere in the stored number (`+5355550100`), so "5555 0100", "+53 5555-0100" and
 * "55550100" all find it. Anything else is a name or a plate. null for an empty search.
 */
export type DriverSearch = { kind: 'phone'; pattern: string } | { kind: 'text'; or: string };

export function driverSearch(text: string): DriverSearch | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const digits = phoneDigits(trimmed);
  if (digits) return { kind: 'phone', pattern: `%${digits}%` };
  const value = likeOperand(trimmed);
  return { kind: 'text', or: `full_name.ilike.${value},plate_number.ilike.${value}` };
}

/**
 * The digits of a text that is a phone number: only digits and the signs a phone is written with
 * (spaces, +, -, dots, parentheses), and 3 digits or more. null for anything else.
 */
export function phoneDigits(trimmed: string): string | null {
  const digits = trimmed.replace(/\D/g, '');
  return /^[\d\s+().-]+$/.test(trimmed) && digits.length >= 3 ? digits : null;
}

/** A quoted `%text%` substring operand for ILIKE inside `or=(...)`: LIKE escapes first, then quoting. */
export function likeOperand(trimmed: string): string {
  return postgrestQuote(`%${escapeLikePattern(trimmed)}%`);
}

/**
 * One `column.ilike."%text%"` arm for a user-typed, already trimmed text. PostgREST reads `*` in a
 * LIKE value as `%`, so a text with a star is matched as a regex substring instead, with every
 * regex character escaped so the text is literal.
 */
export function textArm(column: string, trimmed: string): string {
  if (trimmed.includes('*')) {
    return `${column}.imatch.${postgrestQuote(trimmed.replace(/[\\.^$|?*+()[\]{}]/g, '\\$&'))}`;
  }
  return `${column}.ilike.${likeOperand(trimmed)}`;
}

/**
 * The phone-OTP placeholder addresses (phone_<digits>@tricigo.app), case-insensitive and with
 * surrounding spaces: excluded from the email arm of the users search only, so their owners are
 * still found by name and phone (TG-145 C).
 */
const SYNTHETIC_EMAIL_GUARD = postgrestQuote('^[[:space:]]*phone_[0-9]+@tricigo[.]app[[:space:]]*$');

/**
 * The users-list search: name and phone, plus the real email when withEmail (the panel list; the
 * notification picker keeps name and phone). null for a blank search.
 */
export function userSearchOr(text: string, withEmail: boolean): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const arms = [textArm('full_name', trimmed), textArm('phone', trimmed)];
  if (withEmail) arms.push(`and(${textArm('email', trimmed)},email.not.imatch.${SYNTHETIC_EMAIL_GUARD})`);
  return arms.join(',');
}

/**
 * A ride code as riders and support write it ("F1A2B3C4", "#f1a2b3c4"): the first 8 hex
 * characters of the ride id, lower-cased. null when the text is not one.
 */
export function rideCodePrefix(text: string): string | null {
  const m = text.trim().match(/^#?([0-9a-f]{8})$/i);
  return m ? m[1]!.toLowerCase() : null;
}

/** The inclusive id range of every ride whose code is this 8-hex prefix (uuid order is byte order). */
function codeRange(code: string): [string, string] {
  return [`${code}-0000-0000-0000-000000000000`, `${code}-ffff-ffff-ffff-ffffffffffff`];
}

/**
 * The panel rides-list search (TG-145 C). Blank: nothing. `#F1A2B3C4`: that ride code only.
 * Anything else searches both addresses, both names and both phones (a phone-like text by its
 * digits), and a bare 8-hex prefix also adds its ride code as one more arm of the same OR.
 */
export type PanelRideSearch = { kind: 'none' } | { kind: 'code'; code: string } | { kind: 'text'; or: string };

export function panelRideSearch(text: string | undefined): PanelRideSearch {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return { kind: 'none' };
  const code = rideCodePrefix(trimmed);
  if (code && trimmed.startsWith('#')) return { kind: 'code', code };
  const digits = phoneDigits(trimmed);
  const arms = ['pickup_address', 'dropoff_address', 'passenger_name', 'driver_name'].map(c => textArm(c, trimmed));
  for (const column of ['passenger_phone', 'driver_phone']) arms.push(textArm(column, digits ?? trimmed));
  if (code) {
    const [low, high] = codeRange(code);
    arms.push(`and(id.gte.${low},id.lte.${high})`);
  }
  return { kind: 'text', or: arms.join(',') };
}

/** The filters of the rides list, the same for the admin list (rides) and the panel list (panel_rides). */
export interface RideListFilters {
  status?: string;
  /** 'mensajeria' means every shipment: ride_mode cargo, or a legacy row stored as mensajeria. */
  serviceType?: string;
  paymentMethod?: string;
  /** Panel only: a group of methods shown as one option (card = tropipay + stripe). Wins over paymentMethod. */
  paymentMethods?: readonly PaymentMethod[];
  /** A Havana calendar day, 'YYYY-MM-DD'. */
  dateFrom?: string;
  /** A Havana calendar day, 'YYYY-MM-DD', included. */
  dateTo?: string;
  /** A ride code (see rideCodePrefix) or text to find in the pickup or dropoff address. */
  search?: string;
  cityId?: string;
  /** 'cargo' = shipments, 'passenger' = normal rides. Filtering by service_type cannot isolate
      shipments: a delivery is stored with the chosen vehicle's slug, so it looks like any other
      moto/auto ride. */
  rideMode?: 'passenger' | 'cargo';
}

/** The filter methods applyRideListFilters calls; a Supabase query builder has all of them. */
interface RideListQuery<Q> {
  eq(column: string, value: string): Q;
  gte(column: string, value: string): Q;
  lt(column: string, value: string): Q;
  lte(column: string, value: string): Q;
  in(column: string, values: readonly string[]): Q;
  or(filters: string): Q;
}

/**
 * Adds the rides-list filters to a query on rides, panel_rides or panel_ride_search.
 * 'legacy' searches a ride code or the two addresses (rides and panel_rides have no party text);
 * 'panel' searches as panelRideSearch, for panel_ride_search. Every OR group is its own ANDed
 * predicate.
 */
export function applyRideListFilters<Q extends RideListQuery<Q>>(
  query: Q,
  filters: RideListFilters,
  mode: 'legacy' | 'panel' = 'legacy',
): Q {
  let q = query;
  if (filters.status) q = q.eq('status', filters.status);
  if (filters.serviceType === 'mensajeria') {
    // A shipment keeps its vehicle's slug: the same predicate as the rider history
    // (ride.service.ts). A ride mode left over from before is ignored, never contradicted.
    q = q.or('ride_mode.eq.cargo,service_type.eq.mensajeria');
  } else {
    if (filters.serviceType) q = q.eq('service_type', filters.serviceType);
    if (filters.rideMode) q = q.eq('ride_mode', filters.rideMode);
  }
  if (filters.paymentMethods?.length) q = q.in('payment_method', filters.paymentMethods);
  else if (filters.paymentMethod) q = q.eq('payment_method', filters.paymentMethod);
  // Date inputs are Havana calendar days ('YYYY-MM-DD'); raw strings would be read as UTC
  // midnight (4-5h off Cuba's day).
  if (filters.dateFrom) q = q.gte('created_at', havanaDayRangeUtc(filters.dateFrom).start.toISOString());
  if (filters.dateTo) q = q.lt('created_at', havanaDayRangeUtc(filters.dateTo).end.toISOString());
  const trimmed = filters.search?.trim();
  if (trimmed) {
    const search = mode === 'panel' ? panelRideSearch(trimmed) : null;
    const code = search ? (search.kind === 'code' ? search.code : null) : rideCodePrefix(trimmed);
    if (code) {
      const [low, high] = codeRange(code);
      q = q.gte('id', low).lte('id', high);
    } else if (search?.kind === 'text') {
      q = q.or(search.or);
    } else {
      q = q.or(`${textArm('pickup_address', trimmed)},${textArm('dropoff_address', trimmed)}`);
    }
  }
  if (filters.cityId) q = q.eq('city_id', filters.cityId);
  return q;
}
