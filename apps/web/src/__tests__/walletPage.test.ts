// @vitest-environment jsdom
// ============================================================
// /wallet: a failed first load is an error with a retry, not "0 TC"
//
// The page caught the error of its first load and left the balance at its
// default, so the card said "0 TC" as fact. The native TriciCoin tab had the
// same bug and shows an error with a retry until a read succeeds; this is the
// same behaviour on tricigo.com/wallet.
//
// These tests mount the real page (react-dom in jsdom) with @tricigo/api,
// next/navigation and next/link mocked.
// ============================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { formatTriciCoin } from '@tricigo/utils';

vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const walletApi = vi.hoisted(() => ({
  ensureAccount: vi.fn(),
  getBalance: vi.fn(),
  getAccount: vi.fn(),
  getTransactions: vi.fn(),
  getReceipts: vi.fn(),
}));
const paymentApi = vi.hoisted(() => ({
  getActivePaymentProvider: vi.fn(),
  getPaymentProviderConfig: vi.fn(),
  pollIntentStatus: vi.fn(),
  createRechargeIntent: vi.fn(),
}));
const i18n = vi.hoisted(() => {
  // The Spanish defaultValue, or the key: enough to find a text on screen.
  const t = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;
  return { useTranslation: () => ({ t, i18n: { language: 'es' } }) };
});

vi.mock('@tricigo/api', () => ({
  walletService: walletApi,
  paymentService: paymentApi,
  exchangeRateService: { getUsdCupRate: vi.fn(async () => 500) },
  getSupabaseClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: 'rider-1' } } } }) },
  }),
}));
vi.mock('@tricigo/i18n', () => i18n);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }) }));
vi.mock('next/link', async () => {
  const { createElement: h } = await import('react');
  return {
    default: (props: { href: string; children?: unknown }) => h('a', { href: props.href }, props.children as never),
  };
});

import WalletPage from '../app/wallet/page';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function balance(available: number) {
  return {
    available,
    held: 0,
    availableUsdCents: null,
    heldUsdCents: null,
    migrationRate: null,
    migrationBonusPct: null,
    anchorUsdCents: null,
  };
}

const MOVEMENT = {
  id: 'tx-1',
  type: 'ride_payment',
  status: 'posted',
  description: 'Viaje al Capitolio',
  created_at: '2026-11-23T14:00:00Z',
  reference_type: null,
  reference_id: null,
  metadata: null,
  ledger_entries: [{ account_id: 'acc-1', amount: -100 }],
};

let root: Root | null = null;
let host: HTMLElement;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

async function mount(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(WalletPage)); });
  await settle();
}

function screenText(): string {
  return host.textContent ?? '';
}

function click(label: string): void {
  const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}" on screen`);
  act(() => { button.click(); });
}

/** The rider comes back to the tab. */
async function focusTab(): Promise<void> {
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await settle();
}

/**
 * Every text the page showed while `fn` ran, also one a later render in the
 * same act() replaced (added, removed, and the old value of a changed text).
 */
function textsShownDuring(fn: () => void): string {
  const observer = new MutationObserver(() => undefined);
  observer.observe(host, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
  fn();
  const records = observer.takeRecords();
  observer.disconnect();
  return records
    .flatMap((r) => [
      ...Array.from(r.addedNodes).map((n) => n.textContent ?? ''),
      ...Array.from(r.removedNodes).map((n) => n.textContent ?? ''),
      r.oldValue ?? '',
    ])
    .join(' | ');
}

beforeEach(() => {
  // mockReset, not only clearAllMocks: an answer queued with *Once and never
  // used would reach the next test.
  for (const fn of [...Object.values(walletApi), ...Object.values(paymentApi)]) fn.mockReset();
  walletApi.ensureAccount.mockResolvedValue(undefined);
  walletApi.getAccount.mockResolvedValue({ id: 'acc-1', user_id: 'rider-1' });
  walletApi.getTransactions.mockResolvedValue([MOVEMENT]);
  walletApi.getReceipts.mockResolvedValue([]);
  paymentApi.getActivePaymentProvider.mockResolvedValue('netopia');
  paymentApi.getPaymentProviderConfig.mockResolvedValue({ provider: 'netopia', enabled: true });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
  vi.restoreAllMocks();
});

describe('/wallet load errors', () => {
  it('shows an error with a retry, not a balance of 0, when the first load fails', async () => {
    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    await mount();

    expect(screenText()).toContain('No pudimos cargar tu saldo');
    expect(screenText()).not.toContain(formatTriciCoin(0));
    // Without the account there is nothing to list: no filters and no list
    // that loads forever. The receipts link does not need the account.
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('a[href="/wallet/receipts"]')).not.toBeNull();
    expect(walletApi.getTransactions).not.toHaveBeenCalled();

    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    click('Reintentar');
    await settle();
    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain(formatTriciCoin(5794));
    expect(screenText()).not.toContain('No pudimos cargar tu saldo');
    // The history comes back with the account.
    expect(host.querySelector('[role="tablist"]')).not.toBeNull();
    expect(screenText()).toContain('Viaje al Capitolio');
  });

  it('back from a card payment after a failed first load, the card shows the new balance', async () => {
    // NETOPIA sends the rider back to /wallet?intent=<id>.
    window.history.replaceState({}, '', '/wallet?intent=pi-1');
    const poll = deferred<{ status: string }>();
    paymentApi.pollIntentStatus.mockReturnValueOnce(poll.promise);
    walletApi.getReceipts.mockResolvedValue([{ payment_intent_id: 'pi-1', pdf_generated_at: '2026-11-23T14:00:00Z' }]);
    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    try {
      await mount();
      expect(screenText()).toContain('No pudimos cargar tu saldo');

      // The payment settled: the card must not keep the error next to
      // "your balance was updated".
      walletApi.getBalance.mockResolvedValueOnce(balance(15794));
      poll.resolve({ status: 'completed' });
      await settle();
      expect(screenText()).toContain(formatTriciCoin(15794));
      expect(screenText()).not.toContain('No pudimos cargar tu saldo');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('"Reintentar" goes straight to loading, never to a balance of 0', async () => {
    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    await mount();

    walletApi.getBalance.mockReturnValueOnce(deferred<ReturnType<typeof balance>>().promise);
    const shown = textsShownDuring(() => click('Reintentar'));
    expect(shown).not.toContain(formatTriciCoin(0));
    expect(screenText()).toContain('Cargando saldo...');
    expect(screenText()).not.toContain(formatTriciCoin(0));
  });

  it('coming back to the tab after a failed first load loads it again', async () => {
    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    await mount();
    expect(screenText()).toContain('No pudimos cargar tu saldo');

    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await focusTab();
    expect(screenText()).toContain(formatTriciCoin(5794));
    expect(screenText()).not.toContain('No pudimos cargar tu saldo');
    expect(screenText()).toContain('Viaje al Capitolio');
  });

  it('a failed refresh after a good load keeps the balance on screen', async () => {
    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await mount();
    expect(screenText()).toContain(formatTriciCoin(5794));

    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    await focusTab();
    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain(formatTriciCoin(5794));
    expect(screenText()).not.toContain('No pudimos cargar tu saldo');
  });

  it('coming back to the tab while the first load is running does not start another', async () => {
    const first = deferred<ReturnType<typeof balance>>();
    walletApi.getBalance.mockReturnValueOnce(first.promise);
    await mount();

    await focusTab();
    expect(walletApi.getBalance).toHaveBeenCalledTimes(1);

    first.resolve(balance(5794));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5794));
  });
});

// ── The movements ───────────────────────────────────────────
//
// A failed read of the movements left the list empty, so the page said "Sin
// transacciones" as if the rider had no movements. The native TriciCoin tab
// says they could not be read, with a retry; so does this page now.

describe('/wallet movements', () => {
  beforeEach(() => {
    walletApi.getBalance.mockResolvedValue(balance(5794));
  });

  it('says the movements could not be read, not that there are none', async () => {
    walletApi.getTransactions.mockRejectedValueOnce(new Error('Network request failed'));
    await mount();

    expect(screenText()).toContain(formatTriciCoin(5794));
    expect(screenText()).toContain('No pudimos cargar tus movimientos');
    expect(screenText()).not.toContain('Sin transacciones');
  });

  it('"Reintentar" on the notice shows the movements once they are read', async () => {
    walletApi.getTransactions.mockRejectedValueOnce(new Error('Network request failed'));
    await mount();
    expect(screenText()).toContain('No pudimos cargar tus movimientos');

    walletApi.getTransactions.mockResolvedValueOnce([MOVEMENT]);
    click('Reintentar');
    await settle();
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).not.toContain('No pudimos cargar tus movimientos');
  });

  it('a failed refresh after a good read keeps the list and says it is not up to date', async () => {
    await mount();
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).not.toContain('No pudimos cargar tus movimientos');

    walletApi.getTransactions.mockRejectedValueOnce(new Error('Network request failed'));
    await focusTab();
    expect(walletApi.getTransactions).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).toContain('No pudimos cargar tus movimientos');
    expect(screenText()).not.toContain('Sin transacciones');
  });

  it('a good first read that lands while a newer one is still running shows the list', async () => {
    // The tab regained focus during the first read (a slow link, or the page
    // opened in a background tab): the first read must not be thrown away.
    const first = deferred<typeof MOVEMENT[]>();
    walletApi.getTransactions
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(deferred<typeof MOVEMENT[]>().promise);
    await mount();
    await focusTab();
    expect(walletApi.getTransactions).toHaveBeenCalledTimes(2);

    first.resolve([MOVEMENT]);
    await settle();
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).not.toContain('Sin transacciones');
  });

  it('a first read that fails while a newer one is still running says so', async () => {
    let failFirst!: (err: Error) => void;
    walletApi.getTransactions
      .mockReturnValueOnce(new Promise((_, reject) => { failFirst = reject; }))
      .mockReturnValueOnce(deferred<typeof MOVEMENT[]>().promise);
    await mount();
    await focusTab();

    failFirst(new Error('Network request failed'));
    await settle();
    expect(screenText()).toContain('No pudimos cargar tus movimientos');
    expect(screenText()).not.toContain('Sin transacciones');
  });

  it('an older list that answers after a newer one does not replace it', async () => {
    const NEWER = { ...MOVEMENT, id: 'tx-2', description: 'Recarga de hoy' };
    const first = deferred<typeof MOVEMENT[]>();
    walletApi.getTransactions
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce([NEWER, MOVEMENT]);
    await mount();
    await focusTab();
    // The skeleton stays until the first load ends; then the newer list shows.

    first.resolve([MOVEMENT]);
    await settle();
    expect(screenText()).toContain('Recarga de hoy');
  });

  it('an older list that answers after a newer read failed keeps the notice', async () => {
    const first = deferred<typeof MOVEMENT[]>();
    walletApi.getTransactions
      .mockReturnValueOnce(first.promise)
      .mockRejectedValueOnce(new Error('Network request failed'));
    await mount();
    await focusTab();
    expect(screenText()).toContain('No pudimos cargar tus movimientos');

    first.resolve([MOVEMENT]);
    await settle();
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).toContain('No pudimos cargar tus movimientos');
  });

  it('after a card payment, a failed balance read still re-reads the movements', async () => {
    window.history.replaceState({}, '', '/wallet?intent=pi-1');
    const poll = deferred<{ status: string }>();
    paymentApi.pollIntentStatus.mockReturnValueOnce(poll.promise);
    try {
      await mount();
      expect(walletApi.getTransactions).toHaveBeenCalledTimes(1);

      walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
      walletApi.getTransactions.mockRejectedValueOnce(new Error('Network request failed'));
      poll.resolve({ status: 'completed' });
      await settle();
      // The list above does not have the recharge: the notice says so.
      expect(walletApi.getTransactions).toHaveBeenCalledTimes(2);
      expect(screenText()).toContain('No pudimos cargar tus movimientos');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('a slow read that fails after a newer one succeeded does not bring the notice back', async () => {
    walletApi.getTransactions.mockRejectedValueOnce(new Error('Network request failed'));
    await mount();

    let failSlowRead!: (err: Error) => void;
    walletApi.getTransactions.mockReturnValueOnce(new Promise((_, reject) => { failSlowRead = reject; }));
    click('Reintentar');
    await settle();
    walletApi.getTransactions.mockResolvedValueOnce([MOVEMENT]);
    await focusTab();
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).not.toContain('No pudimos cargar tus movimientos');

    failSlowRead(new Error('Network request failed'));
    await settle();
    expect(screenText()).toContain('Viaje al Capitolio');
    expect(screenText()).not.toContain('No pudimos cargar tus movimientos');
  });
});
