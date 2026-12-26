// The tip of a finished ride, for the rider app, its web version and tricigo.com (TG-18).
//
// A tip whose answer is lost may have been charged, and until 00818 the server charges every call. So:
//   - the ride is read right before: a screen can be older than a tip given somewhere else;
//   - the device keeps, from before it goes out until the server answers, that one went out (TipKeeper), also
//     after it is closed. While nobody knows how it ended, no other one goes out from here;
//   - one at a time per ride. The screen also refuses a second tap before it is drawn as busy.
// Since 00818 the server takes one tip per ride and says so (one_tip_per_ride): then sending it again
// is safe, and a lost answer does not leave the rider without a tip.

import { serverRefused } from '../serverVerdict';
import { rideService } from '../services/ride.service';

/** `sent`: one went out and nobody knows how it ended. `done`: the ride has it. */
export type TipMark = 'sent' | 'done' | 'unreadable' | null;

/** Whose turn it is, asked right before the tip goes out. `unknown`: the device cannot keep it. */
export type TipTurn = 'mine' | 'other' | 'unknown';

/** What a device keeps of the tips it sent. Nothing here throws. */
export interface TipKeeper {
  read(rideId: string): TipMark | Promise<TipMark>;
  /** Right before the tip goes out and never earlier. false: not kept, so nothing would stop a second one. */
  rememberSent(rideId: string): boolean | Promise<boolean>;
  rememberDone(rideId: string): void | Promise<void>;
  forget(rideId: string): void | Promise<void>;
  /** Runs `send` while no other tip of this ride does. false: it did not run. */
  inTurn(rideId: string, send: (turn: () => TipTurn) => Promise<void>): Promise<boolean>;
}

export type TipOutcome =
  /**
   * The ride has a tip. `amount` is what the server says, or null when only this device knows. Not
   * `charged`: it was there from before, and this one was not taken.
   */
  | { kind: 'given'; amount: number | null; charged: boolean }
  /** Nobody knows how it ended, or nothing went out, and the server takes one per ride: it can be sent. */
  | { kind: 'again' }
  /** Nobody knows how it ended, and another one could be charged too. `read`: the ride was, and has none yet. */
  | { kind: 'unknown'; read: boolean }
  /** The server refused the one that went out from another tab: there is none. */
  | { kind: 'open' }
  /** None of these charged anything. */
  | { kind: 'balance' }
  | { kind: 'storage' }
  | { kind: 'failed'; error?: unknown };

/** The tip on the ride proves that one went out. None proves nothing: it may still be on its way. */
async function wentOut(rideId: string, keeper: TipKeeper): Promise<{ there: { amount: number | null } | null; read: boolean }> {
  const amount = await rideService.getRideTip(rideId).catch((err: unknown) => {
    console.error('[giveTip] the tip could not be read back:', err);
    return null;
  });
  return { there: amount || (await keeper.read(rideId)) === 'done' ? { amount: amount || null } : null, read: amount !== null };
}

export async function giveTip(tip: { rideId: string; userId: string; amount: number }, keeper: TipKeeper): Promise<TipOutcome> {
  let outcome: TipOutcome = { kind: 'failed' };
  await keeper.inTurn(tip.rideId, async (turn) => { outcome = await send(tip, keeper, turn); });
  return outcome;
}

async function send({ rideId, userId, amount }: { rideId: string; userId: string; amount: number }, keeper: TipKeeper, turn: () => TipTurn): Promise<TipOutcome> {
  let onRide: number;
  let oneEach: boolean;
  try {
    [onRide, oneEach] = await Promise.all([rideService.getRideTip(rideId), rideService.takesOneTipPerRide()]);
  } catch (error) {
    console.error('[giveTip] the ride could not be read before the tip:', error);
    return { kind: 'failed', error };
  }
  const mark = await keeper.read(rideId);
  if (onRide > 0 || mark === 'done') {
    await keeper.rememberDone(rideId);
    return { kind: 'given', amount: onRide || null, charged: false };
  }
  if (oneEach) {
    await keeper.rememberSent(rideId);
  } else {
    if (mark === 'sent') return { kind: 'unknown', read: true };
    const whose = turn();
    if (whose === 'other') return { kind: 'failed' };
    if (mark === 'unreadable' || whose === 'unknown' || !(await keeper.rememberSent(rideId))) return { kind: 'storage' };
  }

  try {
    await rideService.addTip(rideId, userId, amount);
    await keeper.rememberDone(rideId);
    return { kind: 'given', amount, charged: true };
  } catch (error) {
    // What the server says is for the log, in English and about its tables.
    console.error('[giveTip] add_tip failed:', error);
    const { code, message = '', details } = error as { code?: string; message?: string; details?: { amount?: unknown } };
    if (code === 'TIP_ALREADY_SENT') {
      await keeper.rememberDone(rideId);
      const charged = Number(details?.amount);
      return { kind: 'given', amount: charged > 0 ? charged : (await wentOut(rideId, keeper)).there?.amount ?? null, charged: false };
    }
    const refused = serverRefused(error);
    if (refused) {
      await keeper.forget(rideId);
      if (code === 'TIP_NO_BALANCE' || /insufficient balance/i.test(message)) return { kind: 'balance' };
    }
    // Lost and there all the same, or refused because the ride got one while this was on its way.
    const { there, read } = await wentOut(rideId, keeper);
    if (there) {
      await keeper.rememberDone(rideId);
      return { kind: 'given', amount: there.amount, charged: !refused && (!oneEach || there.amount === null || there.amount === amount) };
    }
    if (refused) return { kind: 'failed', error };
    return stillUnknown(rideId, keeper, oneEach, read);
  }
}

async function stillUnknown(rideId: string, keeper: TipKeeper, oneEach: boolean, read: boolean): Promise<TipOutcome> {
  if (!oneEach) return { kind: 'unknown', read };
  await keeper.forget(rideId);
  return { kind: 'again' };
}

/** How a tip that went out from here ended. It sends nothing. */
export async function checkTip(rideId: string, keeper: TipKeeper): Promise<TipOutcome> {
  const [{ there, read }, oneEach] = await Promise.all([wentOut(rideId, keeper), rideService.takesOneTipPerRide()]);
  if (there) {
    await keeper.rememberDone(rideId);
    return { kind: 'given', amount: there.amount, charged: true };
  }
  return (await keeper.read(rideId)) === 'sent' ? stillUnknown(rideId, keeper, oneEach, read) : { kind: 'open' };
}
