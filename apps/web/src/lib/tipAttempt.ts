// A tip whose answer was lost (TG-18). `add_tip` adds to the tip the ride already has, so sending it
// again can charge it twice, and a ride that shows no tip yet proves nothing: the first one may still be
// on its way. So this browser remembers, for all its tabs:
//
//   nothing   no tip went out from here, or the server refused it: it can be sent
//   'sent'    one went out and nobody knows how it ended
//   'done'    the ride has it: a tab that read the ride before that does not send another
//
// A browser that cannot keep the mark (its storage is full, or off) sends no tip: another tab would not know
// of the first one (rememberTipSent). Neither does one that cannot take the turn below.
//
// Two tabs can read the mark at the same instant, before either writes it. So a tab has the turn of the
// ride from the moment it looks until it knows how its tip ended (sendInTurn).

import { CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE, webLocks } from '@tricigo/api';

type TipState = 'sent' | 'done';

const key = (rideId: string) => `tricigo_tip:${rideId}`;
/** The tips that this page knows the ride has, where the browser did not keep it. */
const doneHere = new Set<string>();

function read(rideId: string): TipState | null {
  try {
    const kept = window.localStorage.getItem(key(rideId));
    if (kept === 'sent' || kept === 'done') return kept;
  } catch { /* nothing kept */ }
  return doneHere.has(rideId) ? 'done' : null;
}

/**
 * Right before it is sent and never earlier: the page can be closed before the answer, and a mark left
 * by a tip that never went out would keep the ride without one for good.
 *
 * false: the browser did not keep it, so the tip must not go out. If its answer were lost, another tab, or
 * this page after closing it, would send a second one.
 */
export function rememberTipSent(rideId: string): boolean {
  try {
    window.localStorage.setItem(key(rideId), 'sent');
    return true;
  } catch {
    return false;
  }
}

/** The ride has a tip. */
export function rememberTipDone(rideId: string): void {
  try { window.localStorage.setItem(key(rideId), 'done'); } catch { doneHere.add(rideId); }
}

/** The server refused it. */
export function forgetTipSent(rideId: string): void {
  try { window.localStorage.removeItem(key(rideId)); } catch { /* it keeps nothing */ }
}

/** A tip of this ride went out from this browser and nobody knows how it ended. */
export const isTipUnanswered = (rideId: string): boolean => read(rideId) === 'sent';

export const isTipDone = (rideId: string): boolean => read(rideId) === 'done';

/** Longer than what a browser takes to show one tab what another one wrote. */
const TURN_MS = 300;

/** Whose turn it is, asked right before the tip goes out. `unknown`: the browser cannot keep it. */
export type Turn = 'mine' | 'other' | 'unknown';

/** Without the browser's lock (before 2022): the last tab to write has the turn, and keeps it until another writes. */
async function turnByWriting(rideId: string): Promise<() => Turn> {
  const name = `${key(rideId)}:turn`;
  const mine = `${Date.now()}-${Math.random()}`;
  // Not a yes: this takes more room than the mark of the tip, so with the storage almost full two tabs
  // failed here, kept the mark and sent one tip each.
  try { window.localStorage.setItem(name, mine); } catch { return () => 'unknown'; }
  await new Promise((resolve) => { setTimeout(resolve, TURN_MS); });
  return () => {
    try { return window.localStorage.getItem(name) === mine ? 'mine' : 'other'; } catch { return 'unknown'; }
  };
}

/**
 * Runs `send` in the turn of this tab. With the browser's lock, another tab with the same ride waits for
 * the answer of this one and then reads the ride again. Without it, `turn` says, right before the tip
 * goes out, whether another tab took the turn meanwhile.
 *
 * false: the browser has the lock and refused it (SecurityError in a page it does not trust), so `send` did
 * not run and no tip went out. Writing the turn instead would not do: the other tabs wait for the lock.
 */
export async function sendInTurn(rideId: string, send: (turn: () => Turn) => Promise<void>): Promise<boolean> {
  const started: { sending?: Promise<void>; turn: Turn } = { turn: 'mine' };
  try {
    await webLocks().run(key(rideId), () => (started.sending = send(() => started.turn)));
    return true;
  } catch (err) {
    // The lock broke after it was given, so another tab can have it: a tip that is not out yet stays here.
    // One that is goes on, and only `send` knows how it ends.
    if (started.sending) {
      started.turn = 'other';
      await started.sending;
      return true;
    }
    if ((err as { code?: unknown } | null)?.code !== CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE) {
      console.error('[tipAttempt] the browser refused the turn:', err);
      return false;
    }
  }
  await send(await turnByWriting(rideId));
  return true;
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
