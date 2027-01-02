// What a passenger asked a price for (the assistant, TG-38), made into what the app can price.
import { stripAccents } from './fuzzyMatch';
import type { FixedPlaceKind } from './savedPlaces';
import { scheduleFromField, scheduleProblem } from './scheduleRide';

/**
 * When it is for, from an hour of Cuba like "2026-12-29T05:00". null is now: nothing was said, or it is less
 * than half an hour away. One that does not exist or is past does not get here as one that was understood: the
 * function asks for it (`unclear`, rider/quote.ts). One too far to be scheduled is kept: it has a price.
 */
export function quoteMoment(when: string | null, nowMs: number): Date | null {
  const at = when ? scheduleFromField(when) : null;
  const problem = scheduleProblem(at, nowMs);
  return problem === null || problem === 'too_far' ? at : null;
}

const POSSESSIVE = '(?:(?:a|al|el|la|o|mi|my|the|minha|meu) )*';
const HOME = new RegExp(`^${POSSESSIVE}(?:casa|home|house)$`);
const WORK = new RegExp(`^${POSSESSIVE}(?:trabajo|trabalho|work|oficina|office|job)$`);

/** "mi casa", "work": one of the two places that a passenger can have saved. */
export function fixedPlaceNamed(text: string | null): FixedPlaceKind | null {
  const words = stripAccents(text ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
  return HOME.test(words) ? 'home' : WORK.test(words) ? 'work' : null;
}
