// A tip whose answer was lost (TG-18). `add_tip` adds to the tip the ride already has, so sending it
// again can charge it twice, and a ride that shows no tip yet proves nothing: the first one may still be
// on its way. So this browser remembers, for all its tabs:
//
//   nothing   no tip went out from here, or the server refused it: it can be sent
//   'sent'    one went out and nobody knows how it ended
//   'done'    the ride has it: a tab that read the ride before that does not send another
//
// Two tabs can read the mark at the same instant, before either writes it. So a tab has the turn of the
// ride from the moment it looks until it knows how its tip ended (sendInTurn).

import { CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE, webLocks } from '@tricigo/api';

type TipState = 'sent' | 'done';

const key = (rideId: string) => `tricigo_tip:${rideId}`;
/** Where the browser keeps nothing (private mode), at least while the page is open. */
const inMemory = new Map<string, TipState>();

function read(rideId: string): TipState | null {
  try {
    const kept = window.localStorage.getItem(key(rideId));
    if (kept === 'sent' || kept === 'done') return kept;
  } catch { /* only in memory */ }
  return inMemory.get(rideId) ?? null;
}

function write(rideId: string, state: TipState): void {
  try { window.localStorage.setItem(key(rideId), state); } catch { inMemory.set(rideId, state); }
}

/**
 * Right before it is sent and never earlier: the page can be closed before the answer, and a mark left
 * by a tip that never went out would keep the ride without one for good.
 */
export const rememberTipSent = (rideId: string): void => write(rideId, 'sent');

/** The ride has a tip. */
export const rememberTipDone = (rideId: string): void => write(rideId, 'done');

/** The server refused it. */
export function forgetTipSent(rideId: string): void {
  inMemory.delete(rideId);
  try { window.localStorage.removeItem(key(rideId)); } catch { /* it was only in memory */ }
}

/** A tip of this ride went out from this browser and nobody knows how it ended. */
export const isTipUnanswered = (rideId: string): boolean => read(rideId) === 'sent';

export const isTipDone = (rideId: string): boolean => read(rideId) === 'done';

/** Longer than what a browser takes to show one tab what another one wrote. */
const TURN_MS = 300;

/** Without the browser's lock (before 2022): the last tab to write has the turn, and keeps it until another writes. */
async function turnByWriting(rideId: string): Promise<() => boolean> {
  const name = `${key(rideId)}:turn`;
  const mine = `${Date.now()}-${Math.random()}`;
  // A browser that keeps nothing has nothing to compare: each tab only knows its own tips.
  try { window.localStorage.setItem(name, mine); } catch { return () => true; }
  await new Promise((resolve) => { setTimeout(resolve, TURN_MS); });
  return () => window.localStorage.getItem(name) === mine;
}

/**
 * Runs `send` in the turn of this tab. With the browser's lock, another tab with the same ride waits for
 * the answer of this one and then reads the ride again. Without it, `isMyTurn` says, right before the tip
 * goes out, whether another tab took the turn meanwhile.
 */
export async function sendInTurn(rideId: string, send: (isMyTurn: () => boolean) => Promise<void>): Promise<void> {
  try {
    return await webLocks().run(key(rideId), () => send(() => true));
  } catch (err) {
    // It fails with this before running anything.
    if ((err as { code?: unknown } | null)?.code !== CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE) throw err;
  }
  return send(await turnByWriting(rideId));
}

/**
 * Whether the error is the server saying that it did not take the tip. An error of the database undoes
 * all of it, except the ones that say that the connection went away: those do not know how it ended
 * (classes 08 and 57P, and 40003). PGRST1 to PGRST3 stop before running anything, and so do 000, 002 and
 * 003: PostgREST got no connection to the database. 001 lost the one it had. A lost network, our timeout
 * and a gateway that got tired carry no code.
 */
export function tipWasRefused(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string') return false;
  return /^PGRST(00[023]|[1-3])/.test(code) || (/^[0-9A-Z]{5}$/.test(code) && !/^(08|57P|40003)/.test(code));
}
