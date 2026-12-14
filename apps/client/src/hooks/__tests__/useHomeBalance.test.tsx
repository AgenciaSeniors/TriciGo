// ============================================================
// useHomeBalance when its answers arrive late or out of order.
//
// The hook reads the balance on focus, on app foreground and when the account
// changes, so two reads can be on their way at once, and one can come back
// after the rider signed out. The balance it stores outlives the app, so an
// answer that is no longer the latest must not reach the card or the phone
// (cross-review tg91-tg80-rider-offline-v2, R1 and R2).
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { AppState, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { flush, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { setOnlineStatus, walletService } from '@tricigo/api';
import { create } from 'zustand';
import { beginBalanceRead, clearLastBalances, loadLastBalance, useHomeBalance } from '@/hooks/useHomeBalance';

const RIDER = '11111111-1111-4111-8111-111111111111';

type Balance = Awaited<ReturnType<typeof walletService.getBalance>>;
interface PendingRead {
  answer: (available: number) => Promise<void>;
  fail: () => Promise<void>;
}

/** Every getBalance call waits here until the test answers it. */
let reads: PendingRead[];
let foreground: () => Promise<void>;

const useSession = create<{ userId: string | undefined }>(() => ({ userId: RIDER }));
const signedInAs = (userId: string | undefined) => act(async () => { useSession.setState({ userId }); });

function Card() {
  const balance = useHomeBalance(useSession((s) => s.userId));
  return <Text>{`${balance.kind}:${balance.available ?? 'none'}`}</Text>;
}

beforeEach(() => {
  setOnlineStatus(true);
  useSession.setState({ userId: RIDER });
  reads = [];
  vi.spyOn(walletService, 'getBalance').mockImplementation(() => {
    let resolve!: (b: Balance) => void;
    let reject!: (e: Error) => void;
    const answer = new Promise<Balance>((res, rej) => { resolve = res; reject = rej; });
    reads.push({
      answer: async (available) => { resolve({ available, held: 0, anchorUsdCents: null } as unknown as Balance); await flush(); },
      fail: async () => { reject(new Error('Network request failed')); await flush(); },
    });
    return answer;
  });
  const listeners: ((state: string) => void)[] = [];
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
    listeners.push(listener);
    return { remove: () => { listeners.splice(listeners.indexOf(listener), 1); } };
  }) as never);
  foreground = async () => { await act(async () => { listeners.forEach((l) => l('active')); }); };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a balance read that comes back after sign-out', () => {
  it('is not stored again once the stored balances were cleared', async () => {
    await renderScreen(Card);
    expect(reads).toHaveLength(1);

    await clearLastBalances();
    await reads[0]!.answer(4150);

    expect(await loadLastBalance(RIDER)).toBeNull();
    expect(screenText()).not.toContain('4150');
  });

  it('is not stored after the home screen is gone', async () => {
    const screen = await renderScreen(Card);

    await screen.unmount();
    await reads[0]!.answer(4150);

    expect(await loadLastBalance(RIDER)).toBeNull();
  });

  it('the same account signing in again reads and stores its balance', async () => {
    await renderScreen(Card);
    await signedInAs(undefined);
    await clearLastBalances();
    await signedInAs(RIDER);
    expect(reads).toHaveLength(2);

    await reads[0]!.answer(100);
    expect(await loadLastBalance(RIDER)).toBeNull();

    await reads[1]!.answer(4150);
    expect(screenText()).toContain('live:4150');
    expect(await loadLastBalance(RIDER)).toMatchObject({ available: 4150 });
  });
});

describe('two balance reads on their way at once', () => {
  it('the older answer does not replace the newer one, on the card or on the phone', async () => {
    await renderScreen(Card);
    await foreground();
    expect(reads).toHaveLength(2);

    await reads[1]!.answer(5000);
    await reads[0]!.answer(100);

    expect(screenText()).toContain('live:5000');
    expect(await loadLastBalance(RIDER)).toMatchObject({ available: 5000 });
  });

  it('an older read that fails does not turn a newer balance into "last known"', async () => {
    await renderScreen(Card);
    await foreground();

    await reads[1]!.answer(5000);
    await reads[0]!.fail();

    expect(screenText()).toContain('live:5000');
  });

  it('when the newer read fails, the older answer still counts', async () => {
    await renderScreen(Card);
    await foreground();

    await reads[1]!.fail();
    expect(screenText()).toContain('unavailable:none');
    await reads[0]!.answer(4150);

    expect(screenText()).toContain('live:4150');
    expect(await loadLastBalance(RIDER)).toMatchObject({ available: 4150 });
  });

  it('in order, the last answer is the one shown and stored', async () => {
    await renderScreen(Card);
    await foreground();

    await reads[0]!.answer(100);
    await reads[1]!.answer(5000);

    expect(screenText()).toContain('live:5000');
    expect(await AsyncStorage.getItem(`@tricigo/last_balance:${RIDER}`)).toContain('5000');
  });
});

describe('the stored balance', () => {
  // The home card and the TriciCoin tab read it at the same time.
  it('keeps the newer read when the older one answers last', async () => {
    const older = beginBalanceRead('reader');
    const newer = beginBalanceRead('reader');
    await newer.save({ available: 2251, anchorUsdCents: null, readAt: 2000 });
    await older.save({ available: 100, anchorUsdCents: null, readAt: 3000 });
    expect(await loadLastBalance('reader')).toEqual({ available: 2251, anchorUsdCents: null, readAt: 2000 });
  });

  it('a newer read of another account does not drop this one', async () => {
    const mine = beginBalanceRead('reader');
    await beginBalanceRead('someone-else').save({ available: 7, anchorUsdCents: null });
    await mine.save({ available: 2251, anchorUsdCents: null });
    expect(await loadLastBalance('reader')).toMatchObject({ available: 2251, anchorUsdCents: null });
  });
});
