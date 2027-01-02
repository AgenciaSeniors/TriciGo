// ============================================================
// /wallet: what was read, what was not, and every movement of the wallet.
//
// TG-454: a first read that failed said "0 TriciCoin" as fact, and coming back
// to the tab brought the balance and left the history loading for ever. The six
// cases of PR #1278 are here, against the real services and a fake backend.
// TG-122: the history lists the signed net of each movement (00778), filtered
// by the server, and "Este mes" counts every completed ride.
// ============================================================

import type { ComponentProps } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exchangeRateService, notificationService } from '@tricigo/api';
import {
  flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, queryAllByText, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import NotificationsPage from '@/app/notifications/page';
import WalletPage from '@/app/wallet/page';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/wallet' }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const RIDER = '11111111-1111-4111-8111-111111111111';
const OTHER = '99999999-9999-4999-8999-999999999999';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const OTHER_ACCOUNT = '88888888-8888-4888-8888-888888888888';
const INTENT = 'e0000000-0000-4000-8000-000000000001';
const GIFT = 'a0000000-0000-4000-8000-000000000001';

const FAILED = 'No pudimos cargar tu saldo';
const LAST_KNOWN = 'Último saldo conocido. No pudimos actualizarlo.';
const NO_MOVEMENTS = 'No pudimos cargar tus movimientos';
const NO_PURCHASE = 'No pudimos cargar la compra con tarjeta.';
const OFF = 'no disponible temporalmente';
const ZERO = /(^|[^\d.,])0 TriciCoin/;

const ACCOUNTS = '/rest/v1/wallet_accounts';
const CONFIG = '/rest/v1/platform_config';
const MOVEMENTS = '/rest/v1/rpc/get_my_wallet_movements';
const OLD_HISTORY = '/rest/v1/rpc/get_my_wallet_transactions';
const MONTH = '/rest/v1/rpc/get_my_month_ride_value';

const down = () => json({ code: '57014', message: 'Timed out' }, { status: 500 });

/** A row of get_my_wallet_movements (00778). */
function movement(id: string, over: Record<string, unknown> = {}) {
  return {
    account_id: ACCOUNT, account_type: 'customer_cash', transaction_id: id, created_at: '2026-12-10T12:00:00Z',
    txn_type: 'ride_payment', txn_status: 'posted', reference_category: null, kind: 'ride', net_amount: -100, leg_amounts: [-100],
    ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null, has_more: false, ...over,
  };
}
const gift = (id: string, note: string, net = 600) => movement(id, {
  txn_type: 'transfer_out', reference_category: 'wallet_transfer', kind: 'gift', net_amount: net, leg_amounts: [net], gift_note: note, gift_reversed: false,
});

let backend: FakeSupabase;
/** What the fake wallet holds; a test changes it while the page is open. */
let wallet: { balance: number; rows: unknown[]; extra: Record<string, unknown> };

const accountRow = () => ({
  id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance: wallet.balance, held_balance: 0,
  anchor_usd_cents: null, unbacked_cup: wallet.balance, migration_rate: null, ...wallet.extra,
});
/** getBalance and getAccount read the same table; only the second asks for every column. */
const isAccountRead = (req: FakeRequest) => req.path.includes('select=*') || req.path.includes('select=%2A');
const reads = (path: string) => backend.requests.filter((r) => r.path.startsWith(path));
const balanceReads = () => reads(ACCOUNTS).filter((r) => !isAccountRead(r) && r.path.includes('unbacked_cup'));

function serveWallet() {
  backend.onPath(ACCOUNTS, (req) => restRowsResponse(req, [accountRow()]));
  backend.onPath(MOVEMENTS, () => json(wallet.rows));
}
/** "Reintentar" of the balance card; the history has its own. */
function balanceRetry(): HTMLElement {
  const button = document.querySelector<HTMLElement>('.wallet-balance-card button');
  if (button?.textContent !== 'Reintentar') throw new Error('no "Reintentar" in the balance card');
  return button;
}
/** What is under "Historial de transacciones". */
const historySection = () => getByText('Historial de transacciones').parentElement!.parentElement!;
async function comeBack() {
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await flush();
}
function held() {
  let release!: (res: Response) => void;
  const answer = new Promise<Response>((resolve) => { release = resolve; });
  return { answer, release: (res: Response) => act(async () => { release(res); }) };
}

/** Holds the answers of a handler until `open`. */
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, open: () => act(async () => { release(); }) };
}
/**
 * The first read of the page asks for its balance and gets no answer until `open`: then, what the
 * server had when it was asked. (Before it, creating the account reads the row once.)
 */
async function renderWithFirstReadHeld() {
  const held = gate();
  const row = accountRow();
  let asked = 0;
  backend.onPath(ACCOUNTS, async (req) => {
    asked += 1;
    if (asked > 1) await held.wait;
    return restRowsResponse(req, [row]);
  });
  await renderScreen(WalletPage);
  await waitFor(() => expect(balanceReads()).toHaveLength(1));
  return held;
}
/** More than the second in which two events are one gesture. */
const aMoment = () => act(async () => { await new Promise((r) => setTimeout(r, 1100)); });

/** Every text the page drew while `fn` ran, also one that a later render replaced. */
async function drawnDuring(fn: () => Promise<void>): Promise<string> {
  const seen: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      seen.push(r.oldValue ?? '', r.target.textContent ?? '');
      for (const n of [...r.addedNodes, ...r.removedNodes]) seen.push(n.textContent ?? '');
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
  await fn();
  await flush();
  observer.disconnect();
  return seen.join(' | ');
}

beforeEach(async () => {
  exchangeRateService.invalidateCache();
  window.history.replaceState({}, '', '/wallet');
  localStorage.setItem('tricigo_wallet_migration_ack', '1');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  wallet = { balance: 2500, rows: [gift('g1', 'Feliz cumple')], extra: {} };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  serveWallet();
  await backend.signIn({ id: RIDER });
});
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, '', '/');
});

describe('TG-454: a balance that was not read is not a 0', { timeout: 30_000 }, () => {
  it('a real 0 is shown as 0, with its empty history', async () => {
    wallet = { balance: 0, rows: [], extra: {} };
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toMatch(ZERO));
    await waitFor(() => expect(screenText()).toContain('Los viajes en efectivo se ven en Mis viajes.'));
    expect(screenText()).not.toContain(FAILED);
  });

  it.each([
    ['the account', (req: FakeRequest) => isAccountRead(req)],
    ['only the balance', (req: FakeRequest) => !isAccountRead(req)],
    ['both', () => true],
  ])('when %s cannot be read it says so, and "Reintentar" brings the balance and the history', async (_what, fails) => {
    backend.onPath(ACCOUNTS, (req) => (fails(req) ? down() : restRowsResponse(req, [accountRow()])));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    expect(screenText()).not.toMatch(ZERO);
    // No account, nothing to list: no tabs over a list that loads for ever.
    expect(document.querySelector('[role="tablist"]')).toBeNull();
    expect(reads(MOVEMENTS)).toHaveLength(0);
    expect(document.querySelector('a[href="/wallet/receipts"]')).not.toBeNull();

    serveWallet();
    await press(balanceRetry());
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).not.toContain(FAILED);
    expect(reads(MOVEMENTS)).toHaveLength(1);
  });

  it('the title of the history never stands alone: loading, not loaded with its "Reintentar", or the list', async () => {
    const first = gate();
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', async () => { await first.wait; return down(); });
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Cargando saldo...'));
    expect(historySection().querySelector('[role="tablist"]')).not.toBeNull();
    expect(historySection().textContent).not.toContain(NO_MOVEMENTS);

    await first.open();
    await waitFor(() => expect(historySection().textContent).toContain(NO_MOVEMENTS));
    expect(historySection().textContent).not.toContain('Sin transacciones');
    const retry = [...historySection().querySelectorAll('button')].filter((b) => b.textContent === 'Reintentar');
    expect(retry).toHaveLength(1);

    // It reads the balance and the history.
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
    await press(retry[0]!);
    await waitFor(() => expect(historySection().textContent).toContain('Feliz cumple'));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
  });

  it('a wallet the session cannot see is not a wallet with 0', async () => {
    backend.onPath(ACCOUNTS, (req) => emptyRestResponse(req));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    expect(screenText()).not.toMatch(ZERO);
  });

  it('"Reintentar" goes straight to loading, never through a 0', async () => {
    backend.onPath(ACCOUNTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    const pending = held();
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => pending.answer);
    const drawn = await drawnDuring(() => press(balanceRetry()));
    expect(drawn).not.toMatch(ZERO);
    expect(screenText()).toContain('Cargando saldo...');
    expect(screenText()).not.toMatch(ZERO);
    await pending.release(down());
    await waitFor(() => expect(screenText()).toContain(FAILED));
  });

  it('coming back to the tab after a failed first read brings the balance and the history', async () => {
    backend.onPath(ACCOUNTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    serveWallet();
    await comeBack();
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(document.querySelector('[role="tablist"]')).not.toBeNull();
    expect(reads(MOVEMENTS)).toHaveLength(1);
  });

  it('coming back while the first read is on its way does not start another', async () => {
    const first = held();
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => first.answer);
    await renderScreen(WalletPage);
    await waitFor(() => expect(reads('/rest/v1/rpc/ensure_wallet_account')).toHaveLength(1));
    await comeBack();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(screenText()).toContain('Cargando saldo...');
    await first.release(json(ACCOUNT));
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(reads('/rest/v1/rpc/ensure_wallet_account')).toHaveLength(1);
    expect(balanceReads()).toHaveLength(1);
    expect(reads(MOVEMENTS)).toHaveLength(1);
  });

  it('the tab coming back and a double tap on "Reintentar" are one read', async () => {
    backend.onPath(ACCOUNTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    const before = reads('/rest/v1/rpc/ensure_wallet_account').length;
    serveWallet();
    const retry = balanceRetry();
    await act(async () => {
      retry.click();
      retry.click();
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(reads('/rest/v1/rpc/ensure_wallet_account')).toHaveLength(before + 1);
    expect(reads(MOVEMENTS)).toHaveLength(1);
  });

  it('coming back reads the balance and the history together', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    wallet = { balance: 3100, rows: [gift('g2', 'Para el taxi'), ...wallet.rows], extra: {} };
    await comeBack();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
    await waitFor(() => expect(screenText()).toContain('Para el taxi'));
    expect(balanceReads()).toHaveLength(2);
    expect(reads(MOVEMENTS)).toHaveLength(2);
    // The account exists: only the first read asks for it to be created.
    expect(reads('/rest/v1/rpc/ensure_wallet_account')).toHaveLength(1);
  });

  it('a refresh that fails keeps the last balance and the history, and says it is the last one known', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    backend.onPath(ACCOUNTS, down);
    await comeBack();
    await waitFor(() => expect(screenText()).toContain(LAST_KNOWN));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).toContain('Feliz cumple');
    expect(screenText()).not.toContain(FAILED);
    serveWallet();
    await comeBack();
    await waitFor(() => expect(screenText()).not.toContain(LAST_KNOWN));
  });

  it('a session that ends on the server does not turn the balance into 0', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    backend.onPath(ACCOUNTS, (req) => emptyRestResponse(req));
    await comeBack();
    await waitFor(() => expect(screenText()).toContain(LAST_KNOWN));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).not.toMatch(ZERO);
  });

  it('another account starts from nothing: neither the balance nor a late answer of the first one', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    const late = held();
    backend.onPath(ACCOUNTS, () => late.answer);
    await comeBack();
    // Two reads of the first account are on their way when the second one signs in, and nothing answers it yet.
    const slow = gate();
    backend.onPath('/rest/v1/', async () => { await slow.wait; return down(); });
    const drawn = await drawnDuring(async () => {
      await act(async () => { await backend.signIn({ id: OTHER }); });
      // While the wallet of the second one loads, nothing of the first one is on screen.
      await waitFor(() => expect(screenText()).toContain('Cargando saldo...'));
      expect(screenText()).not.toMatch(/2[.,]?500 TriciCoin/);
      expect(screenText()).not.toContain('Feliz cumple');
      await slow.open();
      await waitFor(() => expect(screenText()).toContain(FAILED));
    });
    expect(screenText()).not.toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).not.toContain('Feliz cumple');
    expect(drawn).not.toMatch(ZERO);
    await late.release(json({ ...accountRow(), balance: 7777 }));
    await flush();
    expect(screenText()).not.toMatch(/7[.,]?777/);

    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(OTHER_ACCOUNT));
    backend.onPath(ACCOUNTS, (req) => restRowsResponse(req, [{ ...accountRow(), id: OTHER_ACCOUNT, user_id: OTHER, balance: 40 }]));
    backend.onPath(MOVEMENTS, () => json([{ ...gift('g9', 'De otra cuenta'), account_id: OTHER_ACCOUNT }]));
    await press(balanceRetry());
    await waitFor(() => expect(screenText()).toContain('De otra cuenta'));
    expect(reads(MOVEMENTS).at(-1)?.body).toMatchObject({ p_account_id: OTHER_ACCOUNT });
  });

  it('without the settings of the payment provider the balance and the history show, and there is no way to pay until they are read', async () => {
    backend.onPath(CONFIG, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).not.toContain(FAILED);
    await waitFor(() => expect(screenText()).toContain(NO_PURCHASE));
    await typeInto(getField('Monto de recarga en USD'), '50');
    expect(queryAllButtons('Continuar al pago')).toHaveLength(0);
    expect(screenText()).not.toContain(OFF);

    backend.onPath(CONFIG, (req) => emptyRestResponse(req));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(isDisabled(getButton('Continuar al pago'))).toBe(false));
    // The amount is still there, and nothing else was read again.
    expect((getField('Monto de recarga en USD') as HTMLInputElement).value).toBe('50');
    expect(screenText()).not.toContain(NO_PURCHASE);
    expect(balanceReads()).toHaveLength(1);
  });

  it('a provider that is off says so, with nothing to retry; while it is read the card says nothing', async () => {
    const slow = gate();
    backend.onPath(CONFIG, async (req) => {
      await slow.wait;
      return req.path.includes('netopia_enabled') ? restRowsResponse(req, [{ key: 'netopia_enabled', value: false }]) : emptyRestResponse(req);
    });
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    await typeInto(getField('Monto de recarga en USD'), '50');
    expect(isDisabled(getButton('Continuar al pago'))).toBe(true);
    expect(screenText()).not.toContain(OFF);
    await slow.open();
    await waitFor(() => expect(screenText()).toContain(OFF));
    expect(isDisabled(getButton('Continuar al pago'))).toBe(true);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
  });

  it('a later read of the provider that fails does not close the purchase', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    await typeInto(getField('Monto de recarga en USD'), '50');
    await waitFor(() => expect(isDisabled(getButton('Continuar al pago'))).toBe(false));
    const before = reads(CONFIG).length;
    backend.onPath(CONFIG, down);
    await comeBack();
    await waitFor(() => expect(reads(CONFIG).length).toBeGreaterThan(before));
    await flush();
    expect(isDisabled(getButton('Continuar al pago'))).toBe(false);
    expect(screenText()).not.toContain(NO_PURCHASE);
  });
});

describe('TG-454: a read that hangs does not block the next one', { timeout: 30_000 }, () => {
  it.each([['the first read', false], ['a refresh', true]])('coming back while %s hangs reads again, and the old one says nothing when it ends', async (_what, loaded) => {
    if (loaded) {
      await renderScreen(WalletPage);
      await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    }
    const hung = gate();
    backend.onPath(ACCOUNTS, async () => { await hung.wait; return down(); });
    await (loaded ? comeBack() : renderScreen(WalletPage));
    await aMoment();
    // The network is back, and so is the person, before that read expires.
    wallet = { balance: 3100, rows: [gift('g2', 'Para el taxi')], extra: {} };
    serveWallet();
    await comeBack();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
    await waitFor(() => expect(screenText()).toContain('Para el taxi'));
    await hung.open();
    await flush();
    expect(screenText()).toMatch(/3[.,]?100 TriciCoin/);
    expect(screenText()).not.toContain(LAST_KNOWN);
    expect(screenText()).not.toContain(FAILED);
  });

  it('the older answers of a read that ends last do not replace the newer ones', async () => {
    const rides = (ride_count: number) => json([{ month_start: '2026-12-01T04:00:00Z', ride_count, total_fare_cup: null }]);
    const month = gate();
    backend.onPath(MONTH, async () => { await month.wait; return rides(1); });
    const hung = await renderWithFirstReadHeld();
    await aMoment();
    wallet.balance = 3100;
    serveWallet();
    backend.onPath(MONTH, () => rides(2));
    await comeBack();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
    await waitFor(() => expect(screenText()).toContain('2Viajes'));
    await hung.open();
    await month.open();
    await flush();
    expect(screenText()).toMatch(/3[.,]?100 TriciCoin/);
    expect(screenText()).not.toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).toContain('2Viajes');
  });

  it('a slow read that answers first shows, and the newer one replaces it', async () => {
    const first = await renderWithFirstReadHeld();
    const second = gate();
    await aMoment();
    wallet.balance = 3100;
    backend.onPath(ACCOUNTS, async (req) => { await second.wait; return restRowsResponse(req, [accountRow()]); });
    await comeBack();
    await first.open();
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?500 TriciCoin/));
    await second.open();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
  });

  // Cross-review R1-02: the old balance is still the last one known, not the balance of now.
  it('an old answer that comes after a newer read failed does not erase that failure', async () => {
    const first = await renderWithFirstReadHeld();
    await aMoment();
    backend.onPath(ACCOUNTS, down);
    await comeBack();
    await waitFor(() => expect(screenText()).toContain(FAILED));
    await first.open();
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?500 TriciCoin/));
    expect(screenText()).toContain(LAST_KNOWN);

    await aMoment();
    wallet.balance = 3100;
    serveWallet();
    await comeBack();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
    expect(screenText()).not.toContain(LAST_KNOWN);
  });

  it('nor does it while a third read is on its way', async () => {
    const first = await renderWithFirstReadHeld();
    await aMoment();
    const second = gate();
    backend.onPath(ACCOUNTS, async () => { await second.wait; return down(); });
    await comeBack();
    await aMoment();
    const third = gate();
    backend.onPath(ACCOUNTS, async (req) => { await third.wait; return restRowsResponse(req, [accountRow()]); });
    await comeBack();
    await second.open();
    await first.open();
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?500 TriciCoin/));
    expect(screenText()).toContain(LAST_KNOWN);
    wallet.balance = 3100;
    await third.open();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
    expect(screenText()).not.toContain(LAST_KNOWN);
  });

  it('the network that comes back in the same second as a read that fails is not missed', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    const hung = gate();
    let answered = 0;
    wallet.balance = 3100;
    backend.onPath(ACCOUNTS, async (req) => {
      answered += 1;
      if (answered > 2) return restRowsResponse(req, [accountRow()]);
      await hung.wait;
      return down();
    });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await hung.open();
    await waitFor(() => expect(screenText()).toMatch(/3[.,]?100 TriciCoin/));
    expect(screenText()).not.toContain(LAST_KNOWN);
    expect(balanceReads()).toHaveLength(3);
  });

  it('"Reintentar" of the history is not lost while the balance is being read', async () => {
    backend.onPath(MOVEMENTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(NO_MOVEMENTS));
    const hung = gate();
    backend.onPath(ACCOUNTS, async () => { await hung.wait; return down(); });
    await comeBack();
    backend.onPath(MOVEMENTS, () => json(wallet.rows));
    await press(await waitFor(() => getButton('Reintentar')));
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    await hung.open();
    await waitFor(() => expect(screenText()).toContain(LAST_KNOWN));
    expect(screenText()).toContain('Feliz cumple');
  });

  it('"Reintentar" of the balance keeps the focus on its card', async () => {
    backend.onPath(ACCOUNTS, down);
    await renderScreen(WalletPage);
    const retry = await waitFor(balanceRetry);
    serveWallet();
    await act(async () => { retry.focus(); });
    await press(retry);
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?500 TriciCoin/));
    expect(document.activeElement?.className).toBe('wallet-balance-card');
  });
});

describe('TG-454: a payment of another account', { timeout: 30_000 }, () => {
  const RESULT = '/rest/v1/rpc/get_recharge_result';
  const PAYMENTS = '/rest/v1/payment_intents';
  const paymentOf = (userId: string) => (req: FakeRequest) => restRowsResponse(req, [{ id: INTENT, user_id: userId, status: 'completed' }]);
  beforeEach(() => {
    window.history.replaceState({}, '', `/wallet?intent=${INTENT}`);
    // The id is enough to read the result (00736): it says nothing about whose it is.
    backend.onPath(RESULT, () => json('credited'));
  });

  it.each([
    ['a person cannot see it', (req: FakeRequest) => emptyRestResponse(req)],
    ['an admin sees whose it is', paymentOf(OTHER)],
  ])('%s: no "Recarga exitosa", and the page forgets it', async (_what, answer) => {
    backend.onPath(PAYMENTS, answer);
    const drawn = await drawnDuring(async () => {
      await renderScreen(WalletPage);
      await waitFor(() => expect(window.location.search).toBe(''));
    });
    await waitFor(() => expect(screenText()).toContain('Continuar al pago'));
    expect(drawn + screenText()).not.toContain('Recarga exitosa');
    expect(screenText()).not.toContain('Pago en proceso');
    expect(reads(RESULT)).toHaveLength(0);
  });

  it('goes away when another account signs in, and what happens to it later does not show', async () => {
    let result = 'processing';
    let owner = true;
    backend.onPath(RESULT, () => json(result));
    backend.onPath(PAYMENTS, (req) => (owner ? paymentOf(RIDER)(req) : emptyRestResponse(req)));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Pago en proceso'));
    await waitFor(() => expect(reads(RESULT)).toHaveLength(1));
    const drawn = await drawnDuring(async () => {
      owner = false;
      result = 'credited';
      await act(async () => { await backend.signIn({ id: OTHER }); });
      await waitFor(() => expect(window.location.search).toBe(''));
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    });
    await waitFor(() => expect(screenText()).toContain('Continuar al pago'));
    expect(drawn + screenText()).not.toContain('Recarga exitosa');
    expect(reads(RESULT)).toHaveLength(1);
  });

  const ASKING = 'Comprobando si tienes un pago pendiente…';
  const UNREAD = 'No pudimos comprobar si tienes un pago pendiente.';
  /** Its state, its reference and what can be done with it: none of it for somebody it may not belong to. */
  const SAYS_OF_IT = /Pago en proceso|Salí sin pagar|E0000000|Pago no completado|Recarga exitosa|pagado|procesad/;
  const purchase = () => document.getElementById('wallet-recharge')!;

  it('while nobody can say whose it is, it says nothing of it and offers no other payment', async () => {
    backend.onPath(PAYMENTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(purchase().textContent).toContain(UNREAD));
    expect(purchase().textContent).not.toMatch(SAYS_OF_IT);
    expect(screenText()).not.toContain('Continuar al pago');
    // Whoever has just paid can write to somebody. Without the reference: it may not be theirs.
    expect([...purchase().querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Escribir a soporte', '/support']]);
    // The balance and the history are of this account: they stay.
    expect(screenText()).toContain('Feliz cumple');
    expect(reads(RESULT)).toHaveLength(0);
    expect(window.location.search).toBe(`?intent=${INTENT}`);
    // Asking the provider can close the payment, and it may be of somebody else.
    expect(backend.calls('check-netopia-payment')).toHaveLength(0);
    backend.onPath(PAYMENTS, paymentOf(RIDER));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('Recarga exitosa'));
  });

  it('a question on its way says that it is checking, not that there is a payment', async () => {
    const answer = gate();
    backend.onPath(PAYMENTS, async (req) => { await answer.wait; return paymentOf(RIDER)(req); });
    backend.onPath(RESULT, () => json('processing'));
    // Neither before asking nor once it is known is the form to pay drawn.
    const first = await drawnDuring(async () => {
      await renderScreen(WalletPage);
      await waitFor(() => expect(purchase().textContent).toContain(ASKING));
    });
    expect(first).not.toContain('Continuar al pago');
    expect(purchase().textContent).not.toMatch(SAYS_OF_IT);
    const drawn = await drawnDuring(async () => {
      await answer.open();
      await waitFor(() => expect(purchase().textContent).toContain('Pago en proceso'));
    });
    expect(drawn).not.toContain('Continuar al pago');
    expect(purchase().textContent).toContain('E0000000');
  });

  it('another account that signs in, when whose it is cannot be read, sees nothing of the one before', async () => {
    backend.onPath(RESULT, () => json('processing'));
    backend.onPath(PAYMENTS, paymentOf(RIDER));
    await renderScreen(WalletPage);
    await waitFor(() => expect(purchase().textContent).toContain('E0000000'));
    backend.onPath(PAYMENTS, down);
    await act(async () => { await backend.signIn({ id: OTHER }); });
    await waitFor(() => expect(purchase().textContent).toContain(UNREAD));
    expect(purchase().textContent).not.toMatch(SAYS_OF_IT);
    // It is of the other account after all: as if it had never been there.
    backend.onPath(PAYMENTS, (req) => emptyRestResponse(req));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Continuar al pago'));
    expect(window.location.search).toBe('');
  });

  it('"Reintentar" asks once, says so meanwhile and keeps the focus on its card', async () => {
    backend.onPath(PAYMENTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(purchase().textContent).toContain(UNREAD));
    const answer = gate();
    backend.onPath(PAYMENTS, async (req) => { await answer.wait; return paymentOf(RIDER)(req); });
    const asked = reads(PAYMENTS).length;
    const retry = getButton('Reintentar');
    await act(async () => { retry.focus(); });
    await press(retry);
    expect(purchase().textContent).toContain(ASKING);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
    expect(reads(PAYMENTS)).toHaveLength(asked + 1);
    expect(document.activeElement).toBe(purchase());
    await answer.open();
    await waitFor(() => expect(screenText()).toContain('Recarga exitosa'));
    expect(document.activeElement).toBe(purchase());
  });

  it('"Reintentar" that fails again says it again', async () => {
    backend.onPath(PAYMENTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(purchase().textContent).toContain(UNREAD));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(purchase().textContent).toContain(UNREAD));
    expect(queryAllButtons('Reintentar')).toHaveLength(1);
    expect(screenText()).not.toContain('Continuar al pago');
  });
});

describe('TG-454: back from a card payment', { timeout: 30_000 }, () => {
  beforeEach(() => {
    window.history.replaceState({}, '', `/wallet?intent=${INTENT}`);
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: RIDER, status: 'completed' }]));
  });

  it('a credit after a failed first read shows the new balance, not the error', async () => {
    let result = 'processing';
    backend.onPath('/rest/v1/rpc/get_recharge_result', () => json(result));
    backend.onPath(ACCOUNTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(FAILED));
    result = 'credited';
    wallet = { balance: 15794, rows: [movement('r1', { txn_type: 'recharge', kind: 'recharge', net_amount: 13294, leg_amounts: [13294] })], extra: {} };
    serveWallet();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('Recarga exitosa'));
    await waitFor(() => expect(screenText()).toMatch(/15[.,]?794 TriciCoin/));
    expect(screenText()).not.toContain(FAILED);
    expect(window.location.search).toBe('');
  });

  it('a credit during a read asks again at once, and the balance from before it never shows', async () => {
    const paid = gate();
    backend.onPath('/rest/v1/rpc/get_recharge_result', async () => { await paid.wait; return json('credited'); });
    const before = await renderWithFirstReadHeld();
    const after = gate();
    wallet.balance = 15794;
    backend.onPath(ACCOUNTS, async (req) => { await after.wait; return restRowsResponse(req, [accountRow()]); });
    await paid.open();
    await waitFor(() => expect(screenText()).toContain('Recarga exitosa'));
    // The read from before the credit ends while the new one is on its way.
    await before.open();
    await flush();
    expect(screenText()).not.toMatch(/2[.,]?500 TriciCoin/);
    await after.open();
    await waitFor(() => expect(screenText()).toMatch(/15[.,]?794 TriciCoin/));
    // It reads; it never pays, and never notifies anyone.
    expect(backend.requests.filter((r) => r.path.startsWith('/functions/v1/'))).toHaveLength(0);
  });
});

describe('TG-122: every movement, with its sign', { timeout: 30_000 }, () => {
  it('lists what came in and what went out from the net of each movement', async () => {
    wallet.rows = [
      gift('in', 'Feliz cumple'),
      gift('out', 'Para Ana', -200),
      movement('back', { txn_type: 'adjustment', kind: 'gift_reversal', net_amount: -600, leg_amounts: [-600] }),
      movement('bonus', { txn_type: 'promo_credit', kind: 'bonus', net_amount: 5000, leg_amounts: [5000] }),
      movement('adj', { txn_type: 'adjustment', kind: 'adjustment', net_amount: 100, leg_amounts: [100] }),
      movement('mixed', { net_amount: 250, leg_amounts: [400, -150] }),
    ];
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    const rows = [...document.querySelectorAll('.wallet-tx-item')].map((el) => el.textContent ?? '');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatch(/Regalo recibido.*\+600 TriciCoin/);
    expect(rows[1]).toMatch(/Regalo enviado.*−200 TriciCoin/);
    expect(rows[2]).toMatch(/Regalo revertido.*−600 TriciCoin/);
    expect(rows[3]).toMatch(/Crédito promocional.*\+5[.,]?000 TriciCoin/);
    expect(rows[4]).toMatch(/^Ajuste.*\+100 TriciCoin/);
    expect(rows[5]).toMatch(/Ingreso por viaje.*\+250 TriciCoin/);
    // The older reader listed "0 TriciCoin" rows as charges.
    expect(reads(OLD_HISTORY)).toHaveLength(0);
  });

  it('"Regalos" is asked to the server, so a gift behind the first page shows', async () => {
    backend.onPath(MOVEMENTS, (req) => json((req.body as { p_filter: string }).p_filter === 'gifts'
      ? [gift('old', 'El de noviembre')] : [movement('fx', { txn_type: 'fx_revaluation', kind: 'fx', net_amount: 3, leg_amounts: [3] })]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Ajuste por tipo de cambio'));
    await press(getButton('Filtrar por Regalos'));
    await waitFor(() => expect(screenText()).toContain('El de noviembre'));
    expect(screenText()).not.toContain('Ajuste por tipo de cambio');
    // A refresh keeps the filter.
    await comeBack();
    await waitFor(() => expect(reads(MOVEMENTS)).toHaveLength(3));
    expect(reads(MOVEMENTS).at(-1)?.body).toMatchObject({ p_filter: 'gifts' });
  });

  it('a late answer of the previous filter does not replace the new one', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    const slow = held();
    backend.onPath(MOVEMENTS, (req) => ((req.body as { p_filter: string }).p_filter === 'rides' ? slow.answer : json([])));
    await press(getButton('Filtrar por Viajes'));
    await press(getButton('Filtrar por Bonos'));
    await waitFor(() => expect(screenText()).toContain('Sin transacciones en esta categoría'));
    await slow.release(json([movement('late')]));
    await flush();
    expect(screenText()).toContain('Sin transacciones en esta categoría');
  });

  it('"Cargar más" continues after the last one, and coming back keeps what was loaded', async () => {
    const page = (from: number, more: boolean) => Array.from({ length: 20 }, (_, i) => gift(`m${from + i}`, `Regalo ${from + i}.`)).map((m) => ({ ...m, has_more: more }));
    backend.onPath(MOVEMENTS, (req) => {
      const body = req.body as { p_limit: number; p_before_id?: string };
      if (body.p_before_id) return json(page(20, false));
      return json(body.p_limit === 40 ? [...page(0, false), ...page(20, false)] : page(0, true));
    });
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Regalo 19.'));
    await press(getButton('Cargar más transacciones'));
    await waitFor(() => expect(screenText()).toContain('Regalo 39.'));
    expect(reads(MOVEMENTS).at(-1)?.body).toMatchObject({ p_before_id: 'm19', p_before_at: '2026-12-10T12:00:00Z' });
    expect(queryAllButtons('Cargar más transacciones')).toHaveLength(0);
    await comeBack();
    await waitFor(() => expect(reads(MOVEMENTS)).toHaveLength(3));
    expect(reads(MOVEMENTS).at(-1)?.body).toMatchObject({ p_limit: 40 });
    expect(screenText()).toContain('Regalo 39.');
    expect(queryAllByText('Regalo 5.')).toHaveLength(1);
  });

  it('"Cargar más" that fails says so and can be pressed again', async () => {
    let fails = true;
    backend.onPath(MOVEMENTS, (req) => {
      if (!(req.body as { p_before_id?: string }).p_before_id) return json([{ ...gift('m1', 'Primero'), has_more: true }]);
      return fails ? down() : json([gift('m2', 'Segundo')]);
    });
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Primero'));
    await press(getButton('Cargar más transacciones'));
    await waitFor(() => expect(screenText()).toContain(NO_MOVEMENTS));
    expect(screenText()).toContain('Primero');
    fails = false;
    await press(getButton('Cargar más transacciones'));
    await waitFor(() => expect(screenText()).toContain('Segundo'));
    expect(screenText()).not.toContain(NO_MOVEMENTS);
  });

  it('a history that fails is not an empty one, and "Reintentar" reads it again', async () => {
    backend.onPath(MOVEMENTS, down);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(NO_MOVEMENTS));
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
    expect(screenText()).not.toContain('Sin transacciones');
    serveWallet();
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
  });

  it('without 00778 it lists the older read and offers no filter it cannot apply', async () => {
    backend.onPath(MOVEMENTS, () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }));
    backend.onPath(OLD_HISTORY, () => json([
      { id: 't1', type: 'recharge', status: 'posted', created_at: '2026-12-10T12:00:00Z', ledger_entries: [{ account_id: ACCOUNT, amount: 900 }] },
      { id: 't0', type: 'ride_payment', status: 'posted', created_at: '2026-12-10T12:00:00Z', ledger_entries: [{ account_id: ACCOUNT, amount: 0 }] },
    ]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('+900 TriciCoin'));
    expect(document.querySelectorAll('.wallet-tx-item')).toHaveLength(1);
    expect(isDisabled(getButton('Filtrar por Regalos'))).toBe(true);
    expect(isDisabled(getButton('Filtrar por Todos'))).toBe(false);
  });
});

// Cross-review R1-01. The older reader (00729) pages over every row and the ones of 0 are not
// listed, so a page can come with nothing to show and more to read.
describe('TG-122: without 00778, pages of movements of 0', { timeout: 30_000 }, () => {
  const EMPTY = 'Sin transacciones';
  /** The older history: the amount of each row, from the newest one. */
  function serveOldHistory(amounts: number[]) {
    backend.onPath(MOVEMENTS, () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }));
    backend.onPath(OLD_HISTORY, (req) => {
      const { p_limit, p_offset } = req.body as { p_limit: number; p_offset: number };
      return json(amounts.slice(p_offset, p_offset + p_limit).map((amount, i) => ({
        id: `t${p_offset + i}`, type: 'recharge', status: 'posted', created_at: '2026-12-10T12:00:00Z',
        ledger_entries: [{ account_id: ACCOUNT, amount }],
      })));
    });
  }
  const zeros = (n: number) => Array<number>(n).fill(0);
  const offsets = () => reads(OLD_HISTORY).map((r) => (r.body as { p_offset: number }).p_offset);
  const listed = () => document.querySelectorAll('.wallet-tx-item').length;

  it('a first page of 20 movements of 0 is not an empty history: it goes on to the recharge', async () => {
    serveOldHistory([...zeros(20), 900]);
    const drawn = await drawnDuring(async () => {
      await renderScreen(WalletPage);
      await waitFor(() => expect(screenText()).toContain('+900 TriciCoin'));
    });
    expect(drawn).not.toContain(EMPTY);
    expect(offsets()).toEqual([0, 20]);
    expect(queryAllButtons('Cargar más transacciones')).toHaveLength(0);
  });

  it('it says that there are none only at the end of the history', async () => {
    serveOldHistory(zeros(20));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(EMPTY));
    expect(offsets()).toEqual([0, 20]);
  });

  it('one read does not go through a whole history of 0: it stops, and "Cargar más" goes on', async () => {
    serveOldHistory([...zeros(130), 900]);
    await renderScreen(WalletPage);
    const more = await waitFor(() => getButton('Cargar más transacciones'));
    expect(offsets()).toEqual([0, 20, 40, 60, 80, 100]);
    expect(screenText()).not.toContain(EMPTY);
    expect(screenText()).not.toContain(NO_MOVEMENTS);
    await press(more);
    await waitFor(() => expect(screenText()).toContain('+900 TriciCoin'));
    expect(offsets()).toEqual([0, 20, 40, 60, 80, 100, 120]);
  });

  it('"Cargar más" skips a page of 0 too', async () => {
    serveOldHistory([700, ...zeros(39), 900]);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('+700 TriciCoin'));
    await press(getButton('Cargar más transacciones'));
    await waitFor(() => expect(screenText()).toContain('+900 TriciCoin'));
    expect(offsets()).toEqual([0, 20, 40]);
  });

  it('coming back keeps every movement that was loaded, with the ones of 0 between them', async () => {
    serveOldHistory(Array.from({ length: 60 }, (_, i) => (i % 2 ? 0 : 100 + i)));
    await renderScreen(WalletPage);
    await waitFor(() => expect(listed()).toBe(10));
    await press(getButton('Cargar más transacciones'));
    await waitFor(() => expect(listed()).toBe(20));
    await aMoment();
    const before = offsets().length;
    await comeBack();
    await waitFor(() => expect(offsets().length).toBeGreaterThan(before + 1));
    await flush();
    expect(listed()).toBe(20);
  });
});

describe('TG-122: "Este mes" and the value in dollars', { timeout: 30_000 }, () => {
  const month = (ride_count: number, total_fare_cup: number | null) =>
    backend.onPath(MONTH, () => json([{ month_start: '2026-12-01T04:00:00Z', ride_count, total_fare_cup }]));
  /** The cards under "Este mes", each as "value|label". */
  const cards = () => [...getByText('Este mes').nextElementSibling!.children]
    .map((card) => [...card.children].map((el) => el.textContent).join('|'));

  it('one cash ride is "1 Viaje", though the wallet has no movement of it', async () => {
    wallet.rows = [];
    month(1, 851);
    await renderScreen(WalletPage);
    await waitFor(() => getByText('Este mes'));
    expect(cards()).toEqual(['1|Viaje', '851 CUP|Valor de los viajes', '851 CUP|Promedio por viaje']);
    expect(screenText()).not.toContain('Gastado');
  });

  it('several rides, and a total that is not known when a ride has no fare', async () => {
    month(2, 1851);
    await renderScreen(WalletPage);
    await waitFor(() => getByText('Este mes'));
    expect(cards()).toEqual(['2|Viajes', '1,851 CUP|Valor de los viajes', '926 CUP|Promedio por viaje']);
    month(3, null);
    await comeBack();
    await waitFor(() => expect(cards()).toEqual(['3|Viajes']));
  });

  it('says nothing without rides, or when they cannot be read', async () => {
    month(0, null);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(screenText()).not.toContain('Este mes');
    backend.onPath(MONTH, down);
    await comeBack();
    await waitFor(() => expect(reads(MONTH)).toHaveLength(2));
    expect(screenText()).not.toContain('Este mes');
    expect(screenText()).toMatch(/2[.,]?500 TriciCoin/);
  });

  it.each([
    [4249, 0.3, 0, '≈ $8.50 USD'],
    [4249, 0, 0, '≈ $8.50 USD'],
    [2, null, 2, null],
    [0, null, 0, null],
  ])('balance %s with an anchor of %s cents and %s unbacked never says $0.00', async (balance, anchor, unbacked, line) => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 500, is_current: true }]));
    wallet = { balance, rows: [], extra: { anchor_usd_cents: anchor, unbacked_cup: unbacked } };
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toMatch(/\d TriciCoin/));
    if (line) await waitFor(() => getByText(line));
    await flush();
    expect(screenText()).not.toContain('$0.00 USD');
    expect(screenText()).not.toContain('valor protegido');
    if (!line) expect(screenText()).not.toMatch(/≈ \$[\d.]+ USD/);
  });
});

// jsdom checks the rules. The measurements at 360, 390 and 1366 px, with text at 200 % and in both
// themes, are in the PR.
describe('the history with large text and in both themes', { timeout: 30_000 }, () => {
  const LONG = 'Feliz cumple, que lo pases muy bien con tu familia';

  it('the amount has its own line when both do not fit, and a message is not cut', async () => {
    wallet.rows = [gift('in', LONG), gift('out', 'Para Ana', -200)];
    await renderScreen(WalletPage);
    const message = await waitFor(() => getByText(LONG));
    expect(message.style.whiteSpace).not.toBe('nowrap');
    expect(message.style.textOverflow).not.toBe('ellipsis');
    const rows = [...document.querySelectorAll<HTMLElement>('.wallet-tx-item')];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.style.flexWrap).toBe('wrap');
      // The words ask for room of their own; the amount goes to the end of its line.
      expect((row.children[0] as HTMLElement).style.flex).toBe('1 1 8rem');
      expect((row.children[1] as HTMLElement).style.marginLeft).toBe('auto');
    }
    expect(getByText('Ver recibos →').parentElement!.style.flexWrap).toBe('wrap');
  });

  it('what came in and what went out use the green and red that can be read on the card', async () => {
    wallet.rows = [gift('in', LONG), gift('out', 'Para Ana', -200)];
    await renderScreen(WalletPage);
    await waitFor(() => getByText(LONG));
    expect(getByText('+600 TriciCoin').style.color).toBe('var(--ride-completed-text)');
    expect(getByText('−200 TriciCoin').style.color).toBe('var(--ride-canceled-text)');
  });

  it('a movement worth less than a cent says nothing in dollars', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true }]));
    wallet.rows = [gift('in', LONG), movement('one', { txn_type: 'adjustment', kind: 'adjustment', net_amount: 1, leg_amounts: [1] })];
    await renderScreen(WalletPage);
    await waitFor(() => getByText('≈ +$0.62'));
    expect(screenText()).toContain('+1 TriciCoin');
    expect(screenText()).not.toContain('$0.00');
  });
});

// TG-489: elTOQUE's terms ask to be named as the source of its rate. Once in the page, under the first
// dollars it prices: with no balance those are the ones of the month, or of the movements.
describe('TG-489: the rate says it is from elTOQUE', { timeout: 30_000 }, () => {
  const SOURCE = 'Tasa informal de elTOQUE';
  const serveRate = (source: string) => {
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true, source }]));
  };
  const serveMonth = () => backend.onPath(MONTH, () => json([{ month_start: '2026-12-01T04:00:00Z', ride_count: 2, total_fare_cup: 4850 }]));
  afterEach(() => exchangeRateService.invalidateCache());

  it.each([
    ['the balance', 970, true, '≈ $1.00 USD'],
    ['the month, with no balance', 0, true, 'Promedio por viaje'],
    ['the movements, with no balance and no rides', 0, false, 'Todos'],
  ])('under %s', async (_where, balance, rides, before) => {
    serveRate('eltoque_api');
    wallet.balance = balance;
    wallet.rows = [gift('in', 'Para Ana', 970)];
    if (rides) serveMonth();
    await renderScreen(WalletPage);
    await waitFor(() => getByText('≈ +$1.00'));
    await waitFor(() => getByText(SOURCE));
    expect(queryAllByText(SOURCE)).toHaveLength(1);
    const text = screenText();
    expect(text.indexOf(SOURCE)).toBeGreaterThan(text.indexOf(before));
    // Above whatever comes next: nothing between the first dollars and their source.
    expect(text.slice(text.indexOf(before), text.indexOf(SOURCE))).not.toContain('≈ +$1.00');
  });

  // An FX row says that its dollars did not change, and one worth less than half a cent says none.
  it.each([
    ['only a revaluation', [movement('fx', { kind: 'fx', txn_type: 'fx_revaluation', net_amount: 970, leg_amounts: [970] })], false],
    ['only one worth less than a cent', [gift('small', 'Para Ana', 4)], false],
    ['one with dollars among them', [movement('fx', { kind: 'fx', txn_type: 'fx_revaluation', net_amount: 3, leg_amounts: [3] }), gift('in', 'Para Ana', 970)], true],
  ])('over the movements only if one says its dollars: %s', async (_what, rows, named) => {
    serveRate('eltoque_api');
    wallet.balance = 0;
    wallet.rows = rows;
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain(named ? '≈ +$1.00' : 'TriciCoin'));
    await waitFor(() => expect(screenText()).not.toContain('Sin transacciones'));
    await flush();
    expect(queryAllByText(SOURCE)).toHaveLength(named ? 1 : 0);
  });

  it('not over movements that take the rate of the day the wallet moved to dollars', async () => {
    serveRate('eltoque_api');
    wallet.balance = 0;
    wallet.extra = { migration_rate: 500 };
    wallet.rows = [gift('in', 'Para Ana', 1000)];
    await renderScreen(WalletPage);
    await waitFor(() => getByText('≈ +$2.00'));
    await flush();
    expect(screenText()).not.toContain(SOURCE);
  });

  it.each([['typed by an admin', 'manual', 970], ['with no dollars on the page', 'eltoque_api', 0]])(
    'not for a rate %s', async (_why, source, balance) => {
      serveRate(source);
      wallet.balance = balance;
      wallet.rows = [];
      await renderScreen(WalletPage);
      await waitFor(() => expect(screenText()).toContain(balance ? '≈ $1.00 USD' : 'Sin transacciones'));
      await flush();
      expect(screenText()).not.toContain(SOURCE);
    },
  );
});

describe('TG-122: a gift opened from its notification', { timeout: 30_000 }, () => {
  function serveGift(row: Record<string, unknown> | null) {
    backend.onPath(MOVEMENTS, (req) => ((req.body as { p_gift_transfer_id?: string }).p_gift_transfer_id
      ? json(row ? [row] : []) : json([movement('fx', { kind: 'fx', txn_type: 'fx_revaluation', net_amount: 3, leg_amounts: [3] })])));
    window.history.replaceState({}, '', `/wallet?gift=${GIFT}`);
  }

  it.each([
    ['a gift', { type: 'wallet_credit', transfer_id: GIFT, amount: 600 }, `/wallet?gift=${GIFT}`],
    ['another credit', { type: 'wallet_credit' }, '/wallet'],
  ])('the notification of %s goes to its place', async (_what, data, href) => {
    vi.spyOn(notificationService, 'subscribeToNotifications').mockReturnValue({ unsubscribe: vi.fn() } as never);
    backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, [{
      id: 'n1', user_id: RIDER, type: 'wallet_credit', title: 'Recibiste un regalo', body: 'Ana te envió 600 TriciCoin',
      data, read: true, created_at: '2026-12-10T12:00:00Z',
    }]));
    await renderScreen(NotificationsPage);
    // Each notification is a link (TG-17): it opens in another tab too.
    const link = await waitFor(() => {
      const found = [...document.querySelectorAll('main ul a')].find((a) => a.textContent?.includes('Recibiste un regalo'));
      expect(found).toBeDefined();
      return found!;
    });
    expect(link.getAttribute('href')).toBe(href);
  });

  it('shows it above the history, however old it is', async () => {
    serveGift(gift('g1', 'Feliz cumple'));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Te regalaron TriciCoin'));
    expect(screenText()).toContain('Feliz cumple');
    expect(screenText()).toContain('+600 TriciCoin');
    expect(screenText()).not.toContain('saldo de conductor');
    expect(reads(MOVEMENTS).find((r) => (r.body as { p_gift_transfer_id?: string }).p_gift_transfer_id)?.body)
      .toEqual({ p_gift_transfer_id: GIFT });
  });

  it('the gift of a driver says that it is in the balance of the driver', async () => {
    serveGift({ ...gift('g1', 'Para gasolina'), account_id: OTHER_ACCOUNT, account_type: 'tricicoin' });
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Este regalo está en tu saldo de conductor'));
  });

  it('an id that is not a gift of this person shows nothing', async () => {
    serveGift(null);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Ajuste por tipo de cambio'));
    expect(screenText()).not.toContain('Te regalaron TriciCoin');
  });
});
