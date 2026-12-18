// ============================================================
// /wallet: a failed first load is an error with a retry, not 0 TriciCoin.
//
// The page caught the error of its first load, only logged it and left the
// balance at its default, so the card said "0 TriciCoin" as fact (#1278). The
// rider app's TriciCoin tab already shows an error with "Reintentar" until a
// read succeeds (#1274); this is the same on tricigo.com/wallet.
// - Until a balance is read, a failed load shows the error and "Reintentar",
//   and hides the movement filters and list (without the account they would
//   load forever). The "Ver recibos" link stays.
// - "Reintentar", coming back to the tab, and coming back from a card payment
//   load it all again.
// - A failed refresh after a good read keeps the balance on screen.
// ============================================================

import { act, type ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { exchangeRateService } from '@tricigo/api';
import WalletPage from '@/app/wallet/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/wallet',
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const RIDER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const INTENT = 'e0000000-0000-4000-8000-000000000001';
const MOVEMENT = {
  id: 'payment',
  type: 'ride_payment',
  status: 'posted',
  reference_id: null,
  description: 'Viaje al Capitolio',
  created_at: new Date().toISOString(),
  ledger_entries: [{ account_id: ACCOUNT, amount: -100 }],
};

const LOAD_ERROR = () => tr('wallet.load_error_title', { ns: 'web' });
const RETRY = () => tr('wallet.load_error_retry', { ns: 'web' });
const LOADING = () => tr('wallet.loading_balance', { ns: 'web' });
const ZERO = '0 TriciCoin';

let backend: FakeSupabase;
/** What the wallet reads answer now: a balance, an error, or a wait. */
let wallet: (req: FakeRequest) => Response | Promise<Response>;

function walletRow(balance: number) {
  return { id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance, held_balance: 0 };
}
function serverError(): Response {
  return json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
}
function balanceOf(amount: number) {
  return (req: FakeRequest) => restRowsResponse(req, [walletRow(amount)]);
}
function walletReads(): FakeRequest[] {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/wallet_accounts'));
}
/** Wallet reads that wait until the test opens the gate, then answer `amount`. */
function heldBalance(amount: number): { answer: (req: FakeRequest) => Promise<Response>; open: () => void } {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  return { answer: async (req) => { await gate; return balanceOf(amount)(req); }, open };
}
function hasFilters(): boolean {
  return document.querySelector('[role="tablist"]') !== null;
}
/** The rider comes back to the tab. */
async function focusTab(): Promise<void> {
  await act(async () => { window.dispatchEvent(new Event('focus')); });
}
/** Lets a request that should not happen have the time to happen. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
}
/**
 * Every text the page showed while `fn` ran, also one a later render of the
 * same act() replaced: React rewrites a text node in place, so the added
 * nodes alone miss what it said in between. The records that reach the
 * callback while `fn` awaits are kept too: takeRecords() only returns the
 * ones not delivered yet.
 */
async function textsShownDuring(fn: () => Promise<void>): Promise<string> {
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((delivered) => { records.push(...delivered); });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
  await fn();
  records.push(...observer.takeRecords());
  observer.disconnect();
  expect(records.length).toBeGreaterThan(0);
  return records
    .flatMap((r) => [
      ...Array.from(r.addedNodes).map((n) => n.textContent ?? ''),
      ...Array.from(r.removedNodes).map((n) => n.textContent ?? ''),
      r.oldValue ?? '',
    ])
    .join(' | ');
}

beforeEach(async () => {
  exchangeRateService.invalidateCache();
  window.history.replaceState({}, '', '/wallet');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([MOVEMENT]));
  wallet = serverError;
  backend.onPath('/rest/v1/wallet_accounts', (req) => wallet(req));
  await backend.signIn({ id: RIDER });
  localStorage.setItem('tricigo_wallet_migration_ack', '1');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('/wallet: a balance that did not load', { timeout: 30_000 }, () => {
  it('says so with a retry instead of 0 TriciCoin, and the retry loads it', async () => {
    await renderScreen(WalletPage);

    await waitFor(() => expect(screenText()).toContain(LOAD_ERROR()));
    expect(screenText()).not.toContain(ZERO);
    expect(screenText()).not.toContain(LOADING());
    // Without the account there is nothing to list: no filters and no list
    // that would load forever. The receipts link does not need the account.
    expect(hasFilters()).toBe(false);
    expect(document.querySelector('a[href="/wallet/receipts"]')).not.toBeNull();
    expect(backend.calls('get_my_wallet_transactions')).toHaveLength(0);

    const readsBefore = walletReads().length;
    wallet = balanceOf(5794);
    await press(getButton(RETRY()));
    await waitFor(() => expect(screenText()).toContain('5,794 TriciCoin'));
    expect(walletReads().length).toBeGreaterThan(readsBefore);
    expect(screenText()).not.toContain(LOAD_ERROR());
    // The movements come back with the account.
    await waitFor(() => expect(screenText()).toContain('Viaje al Capitolio'));
    expect(hasFilters()).toBe(true);
  });

  it('"Reintentar" goes straight to loading, never to 0 TriciCoin', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(LOAD_ERROR()));

    wallet = heldBalance(5794).answer;
    const shown = await textsShownDuring(() => press(getButton(RETRY())));
    expect(shown).not.toContain(ZERO);
    expect(screenText()).toContain(LOADING());
    expect(screenText()).not.toContain(ZERO);
    expect(screenText()).not.toContain(LOAD_ERROR());
  });

  it('a retry that fails again keeps the error, never 0', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(LOAD_ERROR()));
    const readsBefore = walletReads().length;

    await press(getButton(RETRY()));
    await waitFor(() => expect(walletReads().length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(screenText()).toContain(LOAD_ERROR()));
    expect(screenText()).not.toContain(ZERO);
    expect(hasFilters()).toBe(false);
  });

  it('coming back to the tab after a failed first load loads it again', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(LOAD_ERROR()));

    wallet = balanceOf(5794);
    await focusTab();
    await waitFor(() => expect(screenText()).toContain('5,794 TriciCoin'));
    expect(screenText()).not.toContain(LOAD_ERROR());
    await waitFor(() => expect(screenText()).toContain('Viaje al Capitolio'));
  });

  it('coming back to the tab while the first load is running does not start another', async () => {
    const first = heldBalance(5794);
    wallet = first.answer;
    await renderScreen(WalletPage);
    await waitFor(() => expect(walletReads().length).toBeGreaterThan(0));
    const reads = walletReads().length;

    await focusTab();
    await settle();
    expect(walletReads()).toHaveLength(reads);

    first.open();
    await waitFor(() => expect(screenText()).toContain('5,794 TriciCoin'));
    expect(screenText()).not.toContain(LOAD_ERROR());
  });

  it('back from a card payment after a failed first load, the card shows the new balance', async () => {
    let credit!: () => void;
    const credited = new Promise<void>((resolve) => { credit = resolve; });
    backend.onPath('/rest/v1/rpc/get_recharge_result', async () => { await credited; return json('credited'); });
    window.history.replaceState({}, '', `/wallet?intent=${INTENT}`);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(LOAD_ERROR()));

    // The payment settled: the card must not keep the error next to
    // "Tu saldo ha sido actualizado".
    wallet = balanceOf(15794);
    credit();
    await waitFor(() => expect(screenText()).toContain(tr('wallet.success_title', { ns: 'web' })));
    await waitFor(() => expect(screenText()).toContain('15,794 TriciCoin'));
    expect(screenText()).not.toContain(LOAD_ERROR());
  });
});

describe('/wallet: a refresh that fails after a good read', { timeout: 30_000 }, () => {
  it('keeps the balance on screen', async () => {
    wallet = balanceOf(5794);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('5,794 TriciCoin'));
    const reads = walletReads().length;

    wallet = serverError;
    await focusTab();
    await waitFor(() => expect(walletReads().length).toBeGreaterThan(reads));
    await settle();
    expect(screenText()).toContain('5,794 TriciCoin');
    expect(screenText()).not.toContain(LOAD_ERROR());
    expect(hasFilters()).toBe(true);
  });
});
