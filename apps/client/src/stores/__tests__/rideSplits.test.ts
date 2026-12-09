import { describe, it, expect } from 'vitest';
import type { RideSplit } from '@tricigo/types';
import { upsertSplit, withKnownNames, splitInviteErrorKind, canWithdrawSplit } from '../rideSplits';

const split = (id: string, share_pct: number, extra: Partial<RideSplit> = {}): RideSplit => ({
  id,
  ride_id: 'r1',
  user_id: `u-${id}`,
  share_pct,
  amount_trc: null,
  payment_status: 'pending',
  invited_by: 'requester',
  accepted_at: null,
  paid_at: null,
  created_at: '2026-10-06T00:00:00Z',
  ...extra,
});

describe('upsertSplit — the invite result and its realtime INSERT both arrive', () => {
  it('adds a split it has not seen', () => {
    expect(upsertSplit([split('a', 50)], split('b', 33.33)).map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('merges a split it already has instead of listing it twice', () => {
    const local = split('b', 33.33, { user_name: 'Beto', user_phone: '+5355555555' });
    const fromRealtime = split('b', 33.33);
    const list = upsertSplit([split('a', 33.33), local], fromRealtime);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ id: 'b', user_name: 'Beto', user_phone: '+5355555555' });
  });
});

describe('withKnownNames — re-reading the splits keeps what the screen already knew', () => {
  it('keeps the typed phone and name the server read does not carry', () => {
    const known = [split('b', 50, { user_name: 'Beto', user_phone: '+5355555555' })];
    const fresh = [split('b', 33.33), split('c', 33.33, { user_name: 'Eva' })];
    expect(withKnownNames(fresh, known)).toEqual([
      split('b', 33.33, { user_name: 'Beto', user_phone: '+5355555555' }),
      split('c', 33.33, { user_name: 'Eva' }),
    ]);
  });

  it('takes the server name over the local one', () => {
    const known = [split('b', 50, { user_name: 'beto' })];
    expect(withKnownNames([split('b', 33.33, { user_name: 'Beto Pérez' })], known)[0]?.user_name).toBe('Beto Pérez');
  });
});

describe('splitInviteErrorKind — what the sheet says when an invite fails', () => {
  it('reads a cash ride from the service', () => {
    expect(splitInviteErrorKind(new Error('SPLIT_ONLY_TRICICOIN'))).toBe('only_tricicoin');
    expect(splitInviteErrorKind({ message: 'SPLIT_ONLY_TRICICOIN' })).toBe('only_tricicoin');
  });

  it('reads the RLS refusal of a trip that just started (split_insert, 42501)', () => {
    expect(
      splitInviteErrorKind({ code: '42501', message: 'new row violates row-level security policy for table "ride_splits"' }),
    ).toBe('too_late');
  });

  it('leaves anything else generic', () => {
    expect(splitInviteErrorKind(new Error('Network request failed'))).toBe('other');
    expect(splitInviteErrorKind(null)).toBe('other');
    expect(splitInviteErrorKind({ code: '23505' })).toBe('other');
  });
});

describe('canWithdrawSplit — "Quitar" only where withdraw_split_invite (00620) allows it (TG-84)', () => {
  it('allows it before pickup, for a pending or an accepted invite', () => {
    for (const status of ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup']) {
      expect(canWithdrawSplit(status, split('a', 50))).toBe(true);
      expect(canWithdrawSplit(status, split('a', 50, { accepted_at: '2026-12-06T21:00:00Z' }))).toBe(true);
    }
  });

  it('refuses it once the trip started or ended (too_late)', () => {
    for (const status of ['in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed']) {
      expect(canWithdrawSplit(status, split('a', 50, { accepted_at: '2026-12-06T21:00:00Z' }))).toBe(false);
    }
  });

  it('refuses a split that is paid or being charged (kept)', () => {
    expect(canWithdrawSplit('accepted', split('a', 50, { payment_status: 'paid', paid_at: '2026-12-06T21:30:00Z' }))).toBe(false);
    expect(canWithdrawSplit('accepted', split('a', 50, { paid_at: '2026-12-06T21:30:00Z' }))).toBe(false);
    expect(canWithdrawSplit('accepted', split('a', 50, { payment_status: 'failed' }))).toBe(false);
  });

  it('refuses it when the ride is not known', () => {
    expect(canWithdrawSplit(null, split('a', 50))).toBe(false);
    expect(canWithdrawSplit(undefined, split('a', 50))).toBe(false);
  });
});
