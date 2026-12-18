// ============================================================
// TG-126 review round 1: one pick per endpoint, from the search box or the
// map to the ride request.
//
// A pick keeps the name the rider read and the address it came with
// (`label` and `address` of a LocationPreset). The street line of its point
// arrives later and only adds to it (`pickedLabel`, TG-105). The request
// waits for that line at most COMPLETION_WAIT_MS from the pick, so a fast
// request sends the same text the page shows, and a slow or failed lookup
// sends the name and the original address.
// ============================================================

import { enrichWithCrossStreets, pickedLabel, reverseGeocodeStructured, searchOriginInCuba, usablePosition } from '@tricigo/utils';
import type { LocationPreset, StreetLine } from '@tricigo/utils';

/** How long a request waits for the street line of a pick, counted from the pick. */
export const COMPLETION_WAIT_MS = 3000;

/**
 * The street, municipality and province of a point, or null after
 * COMPLETION_WAIT_MS, on failure, or when the answer has no street (a nearby
 * POI or a town alone never renames a pick).
 */
export function completeLine(latitude: number, longitude: number, waitMs = COMPLETION_WAIT_MS): Promise<StreetLine | null> {
  const lineOf = (r: StreetLine | null | undefined): StreetLine | null =>
    r && r.street.trim() ? { street: r.street, municipality: r.municipality, province: r.province } : null;
  // Our surveyed corners first (one RPC); the layered reverse lookup, which
  // also waits for map metadata, only when they have nothing for the point.
  const lookup = enrichWithCrossStreets(latitude, longitude)
    .catch(() => null)
    .then((corner) => lineOf(corner) ?? reverseGeocodeStructured(latitude, longitude).then(lineOf));
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), waitMs);
    lookup.then(
      (line) => { clearTimeout(timer); resolve(line); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

/** Whether a pick already says its corner or block ("X e/ Y y Z"), so no line is looked up. */
export function saysItsBlock(loc: LocationPreset): boolean {
  return !!loc.address && loc.address.includes('e/');
}

/** The longest address a ride, a stop or a saved place takes (packages/api/src/schemas.ts). */
export const ADDRESS_MAX_LENGTH = 500;

/**
 * The text of a pick: its name and its address, with what the line adds.
 * Review v2 (B13): the line is optional, so it never makes a valid text
 * invalid. When the completed text would pass ADDRESS_MAX_LENGTH the base
 * (name and address, untouched) is kept instead. A base that is itself too
 * long is returned whole: the request refuses it (`addressTooLong`), it is
 * never cut.
 */
export function presetLabel(loc: LocationPreset, line?: StreetLine | null): string {
  const base = pickedLabel({ displayName: loc.label, address: loc.address || loc.label }, null);
  if (!line) return base;
  const completed = pickedLabel({ displayName: loc.label, address: loc.address || loc.label }, line);
  return completed.length <= ADDRESS_MAX_LENGTH ? completed : base;
}

/** Whether a text is longer than an address may be (B13). */
export function addressTooLong(text: string): boolean {
  return text.length > ADDRESS_MAX_LENGTH;
}

/**
 * A position the page may use without the rider choosing it (GPS fill, "use
 * my location", search origin): a real point, and in production a point in
 * Cuba. Demo mode keeps its cities abroad.
 */
export function usableAutoPosition(latitude: unknown, longitude: unknown, demo: boolean): { latitude: number; longitude: number } | null {
  const p = usablePosition(latitude, longitude);
  if (!p) return null;
  return demo ? p : searchOriginInCuba(p);
}
