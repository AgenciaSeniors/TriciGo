import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride, RideSplit } from '@tricigo/types';

vi.mock('expo-notifications', () => ({
  cancelScheduledNotificationAsync: vi.fn(async () => undefined),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));
vi.mock('@tricigo/utils', () => ({
  logger: { warn: vi.fn() },
  deliveryVehicleToSlug: (v: string) => v,
}));

import { useRideStore } from '../ride.store';

const store = () => useRideStore.getState();
const a: RideSplit = {
  id: 'a', ride_id: 'r1', user_id: 'guest', share_pct: 50,
  amount_trc: null, payment_status: 'pending', invited_by: 'requester',
  accepted_at: null, paid_at: null, created_at: '2026-10-06T00:00:00Z',
};

beforeEach(() => {
  store().resetAll();
  store().setActiveRide({ id: 'r1', status: 'completed', tip_amount: 100 } as Ride);
  store().setSplits([a]);
});

describe('split store integration', () => {
  it('preserves all three store mutations during a shared read', async () => {
    const b = { ...a, id: 'b' };
    const c = { ...a, id: 'c' };
    store().addSplit(b);
    let resolve!: (splits: RideSplit[]) => void;
    const read = store().refreshSplits('r1', () => new Promise((done) => { resolve = done; }));
    store().removeSplit('a');
    store().updateSplit({ ...b, accepted_at: '2026-11-24T12:00:00Z' });
    store().addSplit(c);
    resolve([a, b]);
    await read;
    expect(store().splits).toEqual([{ ...b, accepted_at: '2026-11-24T12:00:00Z' }, c]);
  });

  it('does not let a late realtime event undo a confirmed payment (R1-01)', () => {
    const paid = {
      ...a, accepted_at: '2026-11-24T12:00:00Z', payment_status: 'paid' as const,
      amount_trc: 500, paid_at: '2026-11-24T12:30:00Z',
    };
    store().setSplits([paid]);
    store().updateSplit({ ...a, accepted_at: '2026-11-24T12:00:00Z' }); // the acceptance, delivered late
    expect(store().splits[0]).toMatchObject({
      payment_status: 'paid', amount_trc: 500, paid_at: '2026-11-24T12:30:00Z', accepted_at: '2026-11-24T12:00:00Z',
    });
  });

  it('does not let a late realtime event drop an acceptance', () => {
    store().setSplits([{ ...a, accepted_at: '2026-11-24T12:00:00Z' }]);
    store().addSplit({ ...a, share_pct: 33.33 }); // the INSERT, delivered late, with the lowered share
    expect(store().splits[0]).toMatchObject({ accepted_at: '2026-11-24T12:00:00Z', share_pct: 33.33 });
  });

  it('ignores the answer to an invite made for a ride that is no longer current (R1-02)', () => {
    store().setActiveRide({ id: 'r2', status: 'accepted' } as Ride);
    store().setSplits([]);
    store().addSplitForRide('r1', { ...a, id: 'old-invite' });
    expect(store().splits).toEqual([]);
    store().addSplitForRide('r2', { ...a, id: 'new-invite', ride_id: 'r2' });
    expect(store().splits.map((s) => s.id)).toEqual(['new-invite']);
  });

  it('does not bring back an invite that arrived and was withdrawn while reading', async () => {
    // Cross-review round 2: b was in neither the first nor the last list, so
    // comparing those two alone let the late read restore it.
    const b = { ...a, id: 'b' };
    let resolve!: (splits: RideSplit[]) => void;
    const read = store().refreshSplits('r1', () => new Promise((done) => { resolve = done; }));
    store().addSplit(b); // realtime INSERT
    store().removeSplit('b'); // the requester withdraws it
    resolve([a, b]); // the read was taken before the withdrawal
    await read;
    expect(store().splits.map((s) => s.id)).toEqual(['a']);
  });

  it('keeps an invite that was withdrawn and then made again while reading', async () => {
    const b = { ...a, id: 'b' };
    let resolve!: (splits: RideSplit[]) => void;
    const read = store().refreshSplits('r1', () => new Promise((done) => { resolve = done; }));
    store().removeSplit('a');
    store().addSplit({ ...a, share_pct: 33.33 });
    store().addSplit(b);
    resolve([a]);
    await read;
    expect(store().splits.map((s) => [s.id, s.share_pct])).toEqual([['a', 33.33], ['b', 50]]);
  });

  it.each(['resetDraft', 'resetAll', 'changeRide', 'cancelRide'] as const)(
    'invalidates pending reads on %s',
    async (action) => {
      if (action === 'cancelRide') {
        // Cancellation is a transition from an active ride, never from completed.
        store().setActiveRide({
          ...store().activeRide!, status: 'accepted', driver_id: 'driver-1',
          updated_at: '2026-12-12T18:00:00Z',
        });
      }
      let resolve!: (splits: RideSplit[]) => void;
      const read = store().refreshSplits('r1', () => new Promise((done) => { resolve = done; }));
      if (action === 'changeRide') store().setActiveRide({ id: 'r2' } as Ride);
      else if (action === 'cancelRide') {
        expect(store().updateRideFromRealtime({
          ...store().activeRide!, status: 'canceled', updated_at: '2026-12-12T18:01:00Z',
        })).toBe(true);
      } else store()[action]();
      store().setActiveRide({ id: 'r1' } as Ride);
      const afterReset = store().splits;
      resolve([{ ...a, id: 'stale' }]);
      await read;
      expect(store().splits).toBe(afterReset);
    },
  );

  it('does not cancel a completed ride or clear its splits', () => {
    const held = store().activeRide!;
    const splits = store().splits;
    expect(store().updateRideFromRealtime({ ...held, status: 'canceled' })).toBe(false);
    expect(store().activeRide).toBe(held);
    expect(store().splits).toBe(splits);
  });

  it('adds the confirmed tip to the latest store value rather than a render snapshot', () => {
    store().addConfirmedTip('r1', 300);
    expect(store().activeRide?.tip_amount).toBe(400);
    store().addConfirmedTip('r1', 200);
    expect(store().activeRide?.tip_amount).toBe(600);
    // Review of #2090: sent with 600 on the ride, and a read brought it before its answer.
    store().setActiveRide({ ...store().activeRide!, tip_amount: 700 });
    store().addConfirmedTip('r1', 100, 600);
    expect(store().activeRide?.tip_amount).toBe(700);
    store().addConfirmedTip('r1', 50, 700);
    expect(store().activeRide?.tip_amount).toBe(750);
    store().setActiveRide({ id: 'r2', tip_amount: 0 } as Ride);
    store().addConfirmedTip('r1', 300);
    expect(store().activeRide?.tip_amount).toBe(0);
  });
});
