// ============================================================
// The SOS SMS that broadcast-emergency sends to a user's trusted contacts.
//
// Every value in the text comes from the database, never from the request
// (2026-10-06). Before, the app sent rider_name, driver_name and
// vehicle_plate and the function pasted them into the SMS unchecked, so any
// account could send texts of its choosing, signed "TriciGo", to numbers it
// put in its own trusted contacts. This module only formats; the EF looks up
// the caller's name and, for a ride the caller is the passenger of, the
// driver's name and plate, and reduces names to first name and initial.
//
// Pure module with no remote imports, so packages/api's vitest runs its test.
// ============================================================

export type SosLocale = 'es' | 'en' | 'pt';

export interface SosFields {
  /** Not a usable position (none, or 0,0: see validCoordinates): the SMS says it is not known. */
  latitude: number | null;
  longitude: number | null;
  riderName: string | null;
  driverName: string | null;
  vehiclePlate: string | null;
}

/** Trims, collapses whitespace, drops control characters and caps the length. */
export function cleanSmsField(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  // deno-lint-ignore no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

/**
 * A person's name as it may appear in an SOS SMS: first name and the initial
 * of the next word, letters only ("Ana María Pérez" → "Ana M."). full_name is
 * written by its owner, so the full value would still let an account put up
 * to 40 characters of its own text, a link included, in a text signed TriciGo.
 */
export function smsPersonName(fullName: unknown): string | null {
  if (typeof fullName !== 'string') return null;
  const words = fullName
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}'-]/gu, ''))
    .filter((w) => /\p{L}/u.test(w));
  if (words.length === 0) return null;
  const first = Array.from(words[0]).slice(0, 20).join('');
  if (words.length === 1) return first;
  return `${first} ${Array.from(words[1])[0].toUpperCase()}.`;
}

/**
 * A position an SOS can point to. 0,0 is where a missing position falls when an app
 * writes `?? 0`: an SOS sent without a GPS fix put a map link to the Gulf of Guinea in
 * the SMS (2026-12-09). Nobody using TriciGo is there.
 * Same rule as `usablePosition` in packages/utils/src/geo.ts (the apps): keep them in sync.
 */
export function validCoordinates(latitude: unknown, longitude: unknown): boolean {
  return typeof latitude === 'number' && typeof longitude === 'number'
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    && !(latitude === 0 && longitude === 0);
}

/** The words of the SMS in each language. `someone` stands in for a caller without a name. */
const SOS_WORDS: Record<SosLocale, { alert: string; someone: string; help: string; map: string; noPlace: string; driver: string }> = {
  es: { alert: 'EMERGENCIA', someone: 'Un contacto tuyo', help: 'necesita ayuda', map: 'Mapa', noPlace: 'Ubicación no disponible.', driver: 'Conductor' },
  en: { alert: 'EMERGENCY', someone: 'Someone you know', help: 'needs help', map: 'Map', noPlace: 'Location unavailable.', driver: 'Driver' },
  pt: { alert: 'EMERGÊNCIA', someone: 'Um contato seu', help: 'pede ajuda', map: 'Mapa', noPlace: 'Localização indisponível.', driver: 'Motorista' },
};

/** What vehicles.plate_number holds for a moto or triciclo without a plate (00745). */
const NO_PLATE = /^sin chapa$/i;

/**
 * The text of the SOS SMS. It goes out in UCS-2 (70 characters in one part, 67 per part when it is
 * split) and is written to fit in two with the driver and the plate in it (TG-3): a part that gets
 * lost on the way loses the message. "Necesita ayuda" and not "pidió ayuda", which reads as if
 * TriciGo were already dealing with it.
 */
export function buildSosSmsBody(f: SosFields, locale: SosLocale): string {
  const w = SOS_WORDS[locale] ?? SOS_WORDS.es;
  // Without a position the SMS still goes out (the contacts have to know), and says the
  // position is not known instead of pointing at a place. Five decimals are one meter.
  const place = validCoordinates(f.latitude, f.longitude)
    ? `${w.map}: https://maps.google.com/?q=${(f.latitude as number).toFixed(5)},${(f.longitude as number).toFixed(5)}`
    : w.noPlace;
  const plate = f.vehiclePlate && !NO_PLATE.test(f.vehiclePlate) ? f.vehiclePlate : null;
  const driver = [f.driverName, plate].filter(Boolean).join(' / ');

  // No leading emoji: carriers silently filter 🚨-led alert SMS even with a
  // 'delivered' DLR (A/B verified 2026-07-02; see migration 00475).
  return `${w.alert} TriciGo: ${f.riderName || w.someone} ${w.help}. ${place}${driver ? ` ${w.driver}: ${driver}` : ''}`;
}
