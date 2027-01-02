// What a browser keeps of the tips it sent, for all its tabs (giveTip.ts):
//
//   nothing   no tip went out from here, or the server refused it: it can be sent
//   'sent'    one went out and nobody knows how it ended
//   'done'    the ride has it: a tab that read the ride before that does not send another
//
// A browser that cannot keep the mark (its storage is full, or off) sends no tip: another tab would not know
// of the first one (rememberSent). Neither does one that cannot take the turn below. With 00818 both can:
// the server takes one tip per ride.
//
// Two tabs can read the mark at the same instant, before either writes it. So a tab has the turn of the
// ride from the moment it looks until it knows how its tip ended (inTurn).

import { CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE, webLocks } from '../services/corporate-request-key';
import type { TipKeeper, TipMark, TipTurn } from './giveTip';

const key = (rideId: string) => `tricigo_tip:${rideId}`;
/** The tips that this page knows the ride has, where the browser did not keep it. */
const doneHere = new Set<string>();

function read(rideId: string): TipMark {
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
function rememberSent(rideId: string): boolean {
  try {
    window.localStorage.setItem(key(rideId), 'sent');
    return true;
  } catch {
    return false;
  }
}

/** The ride has a tip. */
function rememberDone(rideId: string): void {
  try { window.localStorage.setItem(key(rideId), 'done'); } catch { doneHere.add(rideId); }
}

/** The server refused it. */
function forget(rideId: string): void {
  try { window.localStorage.removeItem(key(rideId)); } catch { /* it keeps nothing */ }
}

/** Longer than what a browser takes to show one tab what another one wrote. */
const TURN_MS = 300;

/** Without the browser's lock (before 2022): the last tab to write has the turn, and keeps it until another writes. */
async function turnByWriting(rideId: string): Promise<() => TipTurn> {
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
async function inTurn(rideId: string, send: (turn: () => TipTurn) => Promise<void>): Promise<boolean> {
  const started: { sending?: Promise<void>; turn: TipTurn } = { turn: 'mine' };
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
      console.error('[browserTipKeeper] the browser refused the turn:', err);
      return false;
    }
  }
  await send(await turnByWriting(rideId));
  return true;
}

/** Its reads and writes are immediate, so a page knows what to draw from the start. */
export const browserTipKeeper = { read, rememberSent, rememberDone, forget, inTurn } satisfies TipKeeper;
