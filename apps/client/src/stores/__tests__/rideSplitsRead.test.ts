import { describe, expect, it } from 'vitest';
import type { RideSplit } from '@tricigo/types';
import { createSplitReader, reconcileSplit, upsertSplit, withConfirmedTip, type SplitsRead } from '../rideSplits';
import { completedSplitBreakdown } from '@tricigo/utils';

const split = (id: string, extra: Partial<RideSplit> = {}): RideSplit => ({
  id, ride_id: 'r1', user_id: `u-${id}`, share_pct: 50,
  amount_trc: null, payment_status: 'pending', invited_by: 'requester',
  accepted_at: null, paid_at: null, created_at: '2026-10-06T00:00:00Z', ...extra,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function harness(initial: RideSplit[]) {
  let state = { activeRide: { id: 'r1', status: 'in_progress' } as { id: string; status?: string } | null, splits: initial };
  let landed: SplitsRead | null = null;
  const apply = (splits: RideSplit[], read = landed) => { state = { ...state, splits }; landed = read; };
  const reader = createSplitReader(() => state, apply);
  return {
    ...reader,
    setRide: (id: string | null) => { state = { ...state, activeRide: id ? { id } : null }; },
    close: () => { state = { ...state, activeRide: { id: 'r1', status: 'completed' } }; },
    landed: () => landed,
    get: () => state.splits,
    add: (s: RideSplit) => apply(upsertSplit(state.splits, s)),
    // As the store's removeSplit does.
    remove: (id: string) => { reader.noteRemoved(id); apply(state.splits.filter((s) => s.id !== id)); },
    // As the store's updateSplit does.
    update: (s: RideSplit) => apply(state.splits.map((known) => known.id === s.id ? reconcileSplit(known, s) : known)),
  };
}

describe('shared split reads', () => {
  it.each([true, false])('keeps the sheet result when the older ride read resolves first: %s', async (olderFirst) => {
    const h = harness([split('a')]);
    const older = deferred<RideSplit[]>();
    const newer = deferred<RideSplit[]>();
    const rideRead = h.read('r1', () => older.promise);
    const sheetRead = h.read('r1', () => newer.promise);
    if (olderFirst) {
      older.resolve([split('a')]);
      await rideRead;
      newer.resolve([split('a'), split('b')]);
      await sheetRead;
    } else {
      newer.resolve([split('a'), split('b')]);
      await sheetRead;
      older.resolve([split('a')]);
      await rideRead;
    }
    expect(h.get().map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('does not resurrect a locally withdrawn invite', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.remove('a');
    pending.resolve([split('a')]);
    await read;
    expect(h.get()).toEqual([]);
  });

  it('keeps a payment the read confirmed when an earlier acceptance arrives meanwhile (R1-01)', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.update(split('a', { accepted_at: '2026-11-24T12:00:00Z' })); // realtime, still pending
    pending.resolve([split('a', {
      accepted_at: '2026-11-24T12:00:00Z', payment_status: 'paid', amount_trc: 500, paid_at: '2026-11-24T12:30:00Z',
    })]);
    await read;
    expect(h.get()[0]).toMatchObject({ payment_status: 'paid', amount_trc: 500 });
    const shown = completedSplitBreakdown(4120, 0, h.get(), { payment_method: 'mixed', cash_amount_cup: 2620 });
    expect(shown.requester).toMatchObject({ walletTrc: 1000, cashTrc: 1060 });
    expect(shown.participants[0]).toMatchObject({ walletTrc: 500, cashTrc: 1560 });
  });

  it('does not bring back an invite that arrived and was withdrawn while reading', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.add(split('b'));
    h.remove('b');
    pending.resolve([split('a'), split('b')]);
    await read;
    expect(h.get().map((s) => s.id)).toEqual(['a']);
  });

  it('still lets a later read show an invite withdrawn before it started', async () => {
    // The withdrawal failed on the server after all, or the invite was made
    // again: a read that starts after the withdrawal trusts the server.
    const h = harness([split('a'), split('b')]);
    h.remove('b');
    await h.read('r1', async () => [split('a'), split('b')]);
    expect(h.get().map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('keeps an acceptance received while reading', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.update(split('a', { accepted_at: '2026-11-24T12:00:00Z' }));
    pending.resolve([split('a')]);
    await read;
    expect(h.get()[0]?.accepted_at).toBe('2026-11-24T12:00:00Z');
  });

  it('keeps an invite inserted while reading', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.add(split('b'));
    pending.resolve([split('a')]);
    await read;
    expect(h.get().map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('applies an uncontested read, removes a declined invite and preserves names', async () => {
    const h = harness([split('a'), split('b', { user_name: 'Beto', user_phone: '+5355555555' })]);
    await h.read('r1', async () => [split('b', { share_pct: 33.33 })]);
    expect(h.get()).toEqual([split('b', { share_pct: 33.33, user_name: 'Beto', user_phone: '+5355555555' })]);
  });

  it('keeps an updated row even when the pending read omitted it', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.update(split('a', { accepted_at: '2026-11-24T12:00:00Z' }));
    pending.resolve([]);
    await read;
    expect(h.get()).toEqual([split('a', { accepted_at: '2026-11-24T12:00:00Z' })]);
  });

  it('keeps the name the read brings for a row that arrived by realtime meanwhile', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.add(split('b')); // a realtime INSERT: the row has no name
    pending.resolve([split('a'), split('b', { user_name: 'Eva' })]);
    await read;
    expect(h.get().map((s) => [s.id, s.user_name])).toEqual([['a', undefined], ['b', 'Eva']]);
  });

  it('still lands when the newer read belongs to a screen that closed', async () => {
    // The sheet opens (newer read) and closes before its read returns; the
    // ride screen's older read is superseded, so the sheet's read must land.
    const h = harness([split('a'), split('b')]);
    const rideScreen = deferred<RideSplit[]>();
    const sheet = deferred<RideSplit[]>();
    const older = h.read('r1', () => rideScreen.promise);
    const newer = h.read('r1', () => sheet.promise);
    rideScreen.resolve([split('a'), split('b')]);
    sheet.resolve([split('a')]); // b declined on another phone
    await Promise.all([older, newer]);
    expect(h.get().map((s) => s.id)).toEqual(['a']);
  });

  it('says whether a read landed: one dropped for a newer one that fails did not (TG-109, R1-02)', async () => {
    const h = harness([]);
    const rideScreen = deferred<RideSplit[]>();
    const older = h.read('r1', () => rideScreen.promise);
    const newer = h.read('r1', () => Promise.reject(new Error('offline')));
    await expect(newer).rejects.toThrow('offline');
    rideScreen.resolve([split('a', { accepted_at: '2026-11-24T12:00:00Z' })]);
    expect(await older).toBe(false);
    expect(h.landed()).toBeNull();

    expect(await h.read('r1', async () => [split('a')])).toBe(true);
    expect(h.landed()).toEqual({ rideId: 'r1', closed: false });
  });

  it('a read counts as after the close only when it started after it (TG-109, R1-01)', async () => {
    const h = harness([split('a')]);
    const late = deferred<RideSplit[]>();
    const fromBefore = h.read('r1', () => late.promise);
    h.close();
    late.resolve([split('a')]);
    expect(await fromBefore).toBe(true);
    expect(h.landed()).toEqual({ rideId: 'r1', closed: false });
    await h.read('r1', async () => [split('a')]);
    expect(h.landed()).toEqual({ rideId: 'r1', closed: true });
  });

  it('ignores a read for a ride that is no longer current', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.setRide('r2');
    pending.resolve([]);
    await read;
    expect(h.get().map((s) => s.id)).toEqual(['a']);
  });

  it('invalidates pending reads on reset, including when the same ride is restored', async () => {
    const h = harness([split('a')]);
    const pending = deferred<RideSplit[]>();
    const read = h.read('r1', () => pending.promise);
    h.invalidate();
    h.setRide(null);
    h.setRide('r1');
    pending.resolve([]);
    await read;
    expect(h.get().map((s) => s.id)).toEqual(['a']);
  });

  it('leaves the list intact on failure without retrying', async () => {
    const h = harness([split('a')]);
    let calls = 0;
    await expect(h.read('r1', async () => {
      calls += 1;
      throw new Error('offline');
    })).rejects.toThrow('offline');
    expect(h.get().map((s) => s.id)).toEqual(['a']);
    expect(calls).toBe(1);
  });
});

describe('confirmed tip', () => {
  it('adds 300 to the requester row without changing the paid invitee', () => {
    const ride = { id: 'r1', tip_amount: 0 };
    const splits = [split('a', { payment_status: 'paid', amount_trc: 2060 })];
    expect(completedSplitBreakdown(4120, ride.tip_amount, splits).requesterTrc).toBe(2060);
    const updated = withConfirmedTip(ride, 'r1', 300)!;
    const breakdown = completedSplitBreakdown(4120, updated.tip_amount, splits);
    expect(breakdown.requesterTrc).toBe(2360);
    expect(breakdown.participants[0]?.walletTrc).toBe(2060);
    expect(ride.tip_amount).toBe(0);
  });

  // 00818: a ride has one tip, so a read of the ride that already brought it is not added to.
  it('counts once when the ride already has it, and treats null as zero', () => {
    expect(withConfirmedTip({ id: 'r1', tip_amount: 300 }, 'r1', 300)?.tip_amount).toBe(300);
    expect(withConfirmedTip({ id: 'r1', tip_amount: null }, 'r1', 300)?.tip_amount).toBe(300);
  });

  it('does not tip another ride or restore a cleared ride', () => {
    const other = { id: 'r2', tip_amount: 0 };
    expect(withConfirmedTip(other, 'r1', 300)).toBe(other);
    expect(withConfirmedTip(null, 'r1', 300)).toBeNull();
  });
});
