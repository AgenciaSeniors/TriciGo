// @vitest-environment jsdom
// ============================================================
// TriciCoin and Mis viajes refresh when the rider comes back (QA R9-03)
//
// Both are tabs, and a tab stays mounted. The native screens loaded their data
// once, on mount: after sending a gift of 200 the TriciCoin tab still said
// 5,794 with the home already at 5,594, and a ride that had just ended showed
// up in Mis viajes only after a pull-to-refresh. The web versions refetched on
// focus; the native ones did not.
//
// These tests mount the real native screens (react-dom in jsdom, React Native
// replaced by ./tabScreenStubs) and play the focus and the app-foreground
// events by hand.
// ============================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { formatTriciCoin } from '@tricigo/utils';

vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The wallet screen require()s its coin images at module scope.
  const g = globalThis as { require?: (path: string) => unknown };
  if (typeof g.require !== 'function') g.require = (path: string) => path;
});

const rideApi = vi.hoisted(() => ({
  getRideHistoryFiltered: vi.fn(),
  getScheduledRides: vi.fn(),
}));
const walletApi = vi.hoisted(() => ({
  ensureAccount: vi.fn(),
  getBalance: vi.fn(),
  getAccount: vi.fn(),
  getTransactions: vi.fn(),
  getReceipts: vi.fn(),
  getReceiptSignedUrl: vi.fn(),
}));

vi.mock('react-native', async () => (await import('./tabScreenStubs')).reactNativeStub);
vi.mock('expo-router', async () => (await import('./tabScreenStubs')).expoRouterStub);
vi.mock('@tricigo/i18n', async () => (await import('./tabScreenStubs')).i18nStub);
vi.mock('@/stores/auth.store', async () => (await import('./tabScreenStubs')).authStoreStub);
vi.mock('@/stores/theme.store', async () => (await import('./tabScreenStubs')).themeStoreStub);
vi.mock('@/hooks/useTokens', async () => {
  const s = await import('./tabScreenStubs');
  return { useTokens: () => s.tokensStub };
});

vi.mock('@tricigo/ui/Screen', async () => ({ Screen: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/Text', async () => ({ Text: (await import('./tabScreenStubs')).stub('span') }));
vi.mock('@tricigo/ui/Button', async () => ({ Button: (await import('./tabScreenStubs')).ButtonStub }));
vi.mock('@tricigo/ui/BottomSheet', async () => ({ BottomSheet: (await import('./tabScreenStubs')).BottomSheetStub }));
vi.mock('@tricigo/ui/Input', async () => ({ Input: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/Skeleton', async () => ({ SkeletonListItem: (await import('./tabScreenStubs')).stub('div', 'skeleton') }));
vi.mock('@tricigo/ui/AnimatedCard', async () => {
  const s = await import('./tabScreenStubs');
  return { AnimatedCard: s.stub(), StaggeredList: s.stub() };
});
vi.mock('@tricigo/ui/EmptyState', async () => ({ EmptyState: (await import('./tabScreenStubs')).StateStub }));
vi.mock('@tricigo/ui/ErrorState', async () => ({ ErrorState: (await import('./tabScreenStubs')).StateStub }));
vi.mock('@tricigo/ui/StatusBadge', async () => ({ StatusBadge: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/RouteSummary', async () => ({ RouteSummary: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/WalletMigrationBanner', async () => ({ WalletMigrationBanner: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/HistoryFilters', async () => {
  const { createElement: h } = await import('react');
  return {
    // One button that applies a filter, enough to change the query mid-refresh.
    HistoryFilters: (props: { onFilterChange: (f: { status: string[] }) => void }) =>
      h('button', { onClick: () => props.onFilterChange({ status: ['canceled'] }) }, 'filter-canceled'),
  };
});

vi.mock('@expo/vector-icons', async () => ({ Ionicons: (await import('./tabScreenStubs')).stub('i') }));
vi.mock('expo-linear-gradient', async () => ({ LinearGradient: (await import('./tabScreenStubs')).stub() }));
vi.mock('expo-sharing', () => ({ shareAsync: vi.fn() }));
vi.mock('expo-file-system/legacy', () => ({ cacheDirectory: null, writeAsStringAsync: vi.fn(), EncodingType: { UTF8: 'utf8' } }));
vi.mock('react-native-toast-message', () => ({ default: { show: vi.fn() } }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) },
}));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));
vi.mock('@/lib/pendingRecharge', () => ({
  savePendingRecharge: vi.fn(async () => undefined),
  loadPendingRecharge: vi.fn(async () => null),
  clearPendingRecharge: vi.fn(async () => undefined),
}));
vi.mock('@/utils/vehicleImages', () => ({ vehicleSelectionImages: {} }));

vi.mock('@tricigo/api/services/ride', () => ({ rideService: rideApi }));
vi.mock('@tricigo/api/services/wallet', () => ({ walletService: walletApi }));
vi.mock('@tricigo/api/services/exchange-rate', () => ({ exchangeRateService: { getUsdCupRate: vi.fn(async () => 500) } }));
vi.mock('@tricigo/api/services/payment', () => ({ paymentService: {} }));

import { focusScreen, appComesToForeground, resetScreenStubs, USER_ID } from './tabScreenStubs';
import RidesScreen from '../../app/(tabs)/rides';
import WalletScreen from '../../app/(tabs)/wallet';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((r, fail) => { resolve = r; reject = fail; });
  return { promise, resolve, reject };
}

let root: Root | null = null;
let host: HTMLElement;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

async function mount(screen: ComponentType): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(screen)); });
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

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks keeps the mockResolvedValueOnce queues: an answer a test
  // queued and never used would reach the next test.
  for (const fn of [...Object.values(rideApi), ...Object.values(walletApi)]) fn.mockReset();
  resetScreenStubs();
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  host?.remove();
});

// ── Mis viajes ──────────────────────────────────────────────

function ride(id: string, pickup: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    status: 'completed',
    service_type: 'moto_standard',
    payment_method: 'cash',
    pickup_address: pickup,
    dropoff_address: 'Hotel Nacional',
    created_at: '2026-11-23T14:00:00Z',
    estimated_fare_cup: 1000,
    final_fare_cup: 1000,
    ...extra,
  };
}

function rides(count: number, from = 0) {
  return Array.from({ length: count }, (_, i) => ride(`ride-${from + i}`, `Recogida ${from + i}`));
}

describe('Mis viajes (native) on focus', () => {
  beforeEach(() => {
    rideApi.getScheduledRides.mockResolvedValue([]);
  });

  it.each(['success', 'error'])('does not restore scheduled rides from an initial %s after a newer empty result', async (outcome) => {
    const initial = deferred<unknown[]>();
    rideApi.getScheduledRides.mockReturnValueOnce(initial.promise);
    rideApi.getRideHistoryFiltered.mockResolvedValue([ride('a', 'Capitolio')]);
    await mount(RidesScreen);
    expect(rideApi.getScheduledRides).toHaveBeenCalledTimes(1);

    await act(async () => { focusScreen(); });
    await settle();
    expect(rideApi.getScheduledRides).toHaveBeenCalledTimes(2);
    expect(screenText()).not.toContain('VIAJES PROGRAMADOS');

    if (outcome === 'error') initial.reject(new Error('Network request failed'));
    else initial.resolve([
      ride('s', 'Coppelia', { status: 'searching', is_scheduled: true, scheduled_at: '2026-12-01T15:00:00Z' }),
    ]);
    await settle();
    expect(screenText()).not.toContain('VIAJES PROGRAMADOS');
    expect(screenText()).not.toContain('Error al cargar viajes');
    expect(screenText()).toContain('Capitolio');
  });

  it('keeps newer scheduled rides when the initial request fails', async () => {
    const initial = deferred<unknown[]>();
    rideApi.getScheduledRides.mockReturnValueOnce(initial.promise);
    rideApi.getRideHistoryFiltered.mockResolvedValue([ride('a', 'Capitolio')]);
    await mount(RidesScreen);

    rideApi.getScheduledRides.mockResolvedValueOnce([
      ride('s', 'Coppelia', { status: 'searching', is_scheduled: true, scheduled_at: '2026-12-01T15:00:00Z' }),
    ]);
    await act(async () => { focusScreen(); });
    await settle();
    expect(screenText()).toContain('VIAJES PROGRAMADOS');

    initial.reject(new Error('Network request failed'));
    await settle();
    expect(screenText()).toContain('VIAJES PROGRAMADOS');
    expect(screenText()).not.toContain('Error al cargar viajes');
  });

  it.each(['filter', 'page'])('keeps a pending scheduled read after a history %s change', async (change) => {
    const scheduled = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockResolvedValue(rides(20));
    if (change === 'filter') rideApi.getScheduledRides.mockReturnValueOnce(scheduled.promise);
    await mount(RidesScreen);

    if (change === 'page') {
      rideApi.getScheduledRides.mockReturnValueOnce(scheduled.promise);
      await act(async () => { focusScreen(); });
      await settle();
      rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(5, 20));
      click('rides_history.load_more');
    } else {
      rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('c', 'Viaje cancelado', { status: 'canceled' })]);
      click('filter-canceled');
    }
    await settle();
    expect(rideApi.getScheduledRides).toHaveBeenCalledTimes(change === 'filter' ? 1 : 2);
    expect(screenText()).toContain(change === 'filter' ? 'Viaje cancelado' : 'Recogida 24');

    scheduled.resolve([
      ride('s', 'Coppelia', { status: 'searching', is_scheduled: true, scheduled_at: '2026-12-01T15:00:00Z' }),
    ]);
    await settle();
    expect(screenText()).toContain('VIAJES PROGRAMADOS');
    expect(screenText()).toContain(change === 'filter' ? 'Viaje cancelado' : 'Recogida 24');
  });

  it.each([
    ['focus', focusScreen],
    ['foreground', appComesToForeground],
  ] as const)('refreshes on %s while the initial history is pending', async (_event, returnToScreen) => {
    const initial = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(initial.promise);
    await mount(RidesScreen);
    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(1);
    expect(rideApi.getScheduledRides).toHaveBeenCalledTimes(1);

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('n', 'Viaje nuevo')]);
    await act(async () => { returnToScreen(); });
    await settle();
    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain('Viaje nuevo');

    initial.resolve([ride('a', 'Capitolio')]);
    await settle();
    expect(screenText()).toContain('Viaje nuevo');
    expect(screenText()).not.toContain('Capitolio');
  });

  it('reloads the history and the scheduled rides when the tab regains focus, keeping the list on screen', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('a', 'Capitolio')]);
    await mount(RidesScreen);
    expect(screenText()).toContain('Capitolio');
    // The focus that comes with mounting does not fetch a second time.
    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(1);
    expect(rideApi.getScheduledRides).toHaveBeenCalledTimes(1);

    const reload = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(reload.promise);
    rideApi.getScheduledRides.mockResolvedValueOnce([
      ride('s', 'Coppelia', { status: 'searching', is_scheduled: true, scheduled_at: '2026-12-01T15:00:00Z' }),
    ]);
    await act(async () => { focusScreen(); });

    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(2);
    expect(rideApi.getRideHistoryFiltered).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: USER_ID, page: 0, pageSize: 20 }),
    );
    // Quietly: no skeleton while it loads, the old list stays.
    expect(host.querySelector('[data-testid="skeleton"]')).toBeNull();
    expect(screenText()).toContain('Capitolio');

    reload.resolve([ride('b', 'Plaza de la Revolución'), ride('a', 'Capitolio')]);
    await settle();
    expect(screenText()).toContain('Plaza de la Revolución');
    expect(rideApi.getScheduledRides).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain('VIAJES PROGRAMADOS');
  });

  it('reloads when the app comes back to the foreground', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('a', 'Capitolio')]);
    await mount(RidesScreen);

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('c', 'Malecón'), ride('a', 'Capitolio')]);
    await act(async () => { appComesToForeground(); });
    await settle();

    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain('Malecón');
  });

  it('re-reads every page already loaded instead of cutting the list to the first one', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(5, 20));
    click('rides_history.load_more');
    await settle();
    expect(screenText()).toContain('Recogida 24');

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(25));
    await act(async () => { focusScreen(); });
    await settle();

    expect(rideApi.getRideHistoryFiltered).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 0, pageSize: 40 }),
    );
    expect(screenText()).toContain('Recogida 0');
    expect(screenText()).toContain('Recogida 24');
  });

  it('drops a reload that lands after the rider changed the filters', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('a', 'Capitolio')]);
    await mount(RidesScreen);

    const stale = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(stale.promise);
    await act(async () => { focusScreen(); });

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('x', 'Viaje cancelado', { status: 'canceled' })]);
    click('filter-canceled');
    await settle();
    expect(screenText()).toContain('Viaje cancelado');

    stale.resolve([ride('a', 'Capitolio')]);
    await settle();
    expect(screenText()).toContain('Viaje cancelado');
    expect(screenText()).not.toContain('Capitolio');
  });
});

describe('Mis viajes (native) pull-to-refresh', () => {
  beforeEach(() => {
    rideApi.getScheduledRides.mockResolvedValue([
      ride('s', 'Coppelia', { status: 'searching', is_scheduled: true, scheduled_at: '2026-12-01T15:00:00Z' }),
    ]);
  });

  it('applies the successful focus read when a newer pull-to-refresh fails', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('a', 'Capitolio')]);
    await mount(RidesScreen);

    const focusRead = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(focusRead.promise);
    await act(async () => { focusScreen(); });
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    click('pull-to-refresh');
    await settle();

    focusRead.resolve([ride('n', 'Viaje nuevo'), ride('a', 'Capitolio')]);
    await settle();
    expect(screenText()).toContain('Viaje nuevo');
    expect(screenText()).not.toContain('Error al cargar viajes');
  });

  it('keeps the scheduled rides on screen', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValue([ride('a', 'Capitolio')]);
    await mount(RidesScreen);
    expect(screenText()).toContain('VIAJES PROGRAMADOS');

    click('pull-to-refresh');
    await settle();
    // The history query never returns scheduled rides; reading them from it
    // emptied the section on every pull.
    expect(screenText()).toContain('VIAJES PROGRAMADOS');
    expect(screenText()).toContain('Capitolio');
  });

  it('is not overwritten by a reload on focus that answers after it', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('a', 'Capitolio')]);
    await mount(RidesScreen);

    const late = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(late.promise);
    await act(async () => { focusScreen(); });

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('n', 'Viaje nuevo'), ride('a', 'Capitolio')]);
    click('pull-to-refresh');
    await settle();
    expect(screenText()).toContain('Viaje nuevo');

    late.resolve([ride('a', 'Capitolio')]);
    await settle();
    expect(screenText()).toContain('Viaje nuevo');
  });
});

// ── TriciCoin ───────────────────────────────────────────────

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

function movements(count: number, from = 0) {
  return Array.from({ length: count }, (_, i) => ({
    id: `tx-${from + i}`,
    type: 'ride_payment',
    status: 'posted',
    description: `Movimiento ${from + i}`,
    created_at: '2026-11-23T14:00:00Z',
    reference_type: null,
    reference_id: null,
    ledger_entries: [{ account_id: 'acc-1', amount: -100 }],
  }));
}

describe('TriciCoin (native) on focus', () => {
  beforeEach(() => {
    walletApi.ensureAccount.mockResolvedValue(undefined);
    walletApi.getAccount.mockResolvedValue({ id: 'acc-1' });
    walletApi.getTransactions.mockResolvedValue([]);
    walletApi.getReceipts.mockResolvedValue([]);
  });

  it.each([
    ['focus', focusScreen],
    ['foreground', appComesToForeground],
  ] as const)('refreshes on %s while the initial balance is pending', async (_event, returnToScreen) => {
    const initial = deferred<ReturnType<typeof balance>>();
    walletApi.getBalance.mockReturnValueOnce(initial.promise);
    await mount(WalletScreen);
    expect(walletApi.getBalance).toHaveBeenCalledTimes(1);

    walletApi.getBalance.mockResolvedValueOnce(balance(5594));
    await act(async () => { returnToScreen(); });
    await settle();
    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);

    initial.resolve(balance(5794));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));
    expect(screenText()).not.toContain(formatTriciCoin(5794));
    expect(walletApi.getTransactions).toHaveBeenCalledTimes(2);
  });

  it('keeps a page loaded while a focus refresh of the first page was pending', async () => {
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.getTransactions.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);

    const focusRead = deferred<unknown[]>();
    walletApi.getTransactions.mockReturnValueOnce(focusRead.promise);
    await act(async () => { focusScreen(); });
    await settle();
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 0, 20);

    walletApi.getTransactions.mockResolvedValueOnce(movements(20, 20));
    click('end-reached');
    await settle();
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 1, 20);
    expect(screenText()).toContain('Movimiento 39');

    focusRead.resolve(movements(20));
    await settle();
    expect(screenText()).toContain('Movimiento 0');
    expect(screenText()).toContain('Movimiento 39');

    walletApi.getTransactions.mockResolvedValueOnce(movements(40));
    await act(async () => { focusScreen(); });
    await settle();
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 0, 40);
    expect(screenText()).toContain('Movimiento 39');
  });

  it('keeps a page completed before a newer focus refresh answers, while applying its balance', async () => {
    walletApi.getBalance.mockResolvedValue(balance(5594)).mockResolvedValueOnce(balance(5794));
    walletApi.getTransactions.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);

    const nextPage = deferred<unknown[]>();
    walletApi.getTransactions.mockReturnValueOnce(nextPage.promise);
    click('end-reached');
    await settle();
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 1, 20);

    const focusRead = deferred<unknown[]>();
    walletApi.getTransactions.mockReturnValueOnce(focusRead.promise);
    await act(async () => { focusScreen(); });
    await settle();
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 0, 20);

    nextPage.resolve(movements(20, 20));
    await settle();
    expect(screenText()).toContain('Movimiento 39');

    focusRead.resolve(movements(20));
    await settle();
    expect(screenText()).toContain('Movimiento 0');
    expect(screenText()).toContain('Movimiento 39');
    expect(screenText()).toContain(formatTriciCoin(5594));
    expect(screenText()).not.toContain(formatTriciCoin(5794));

    // An explicit pull still resets the list to the first page.
    walletApi.getTransactions.mockResolvedValueOnce(movements(20));
    click('pull-to-refresh');
    await settle();
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 0, 20);
    expect(screenText()).toContain('Movimiento 19');
    expect(screenText()).not.toContain('Movimiento 39');
  });

  it('re-reads the balance when the tab regains focus, keeping the screen up', async () => {
    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await mount(WalletScreen);
    expect(screenText()).toContain(formatTriciCoin(5794));
    expect(walletApi.getBalance).toHaveBeenCalledTimes(1);

    // A gift of 200 sent from another screen.
    const reload = deferred<ReturnType<typeof balance>>();
    walletApi.getBalance.mockReturnValueOnce(reload.promise);
    await act(async () => { focusScreen(); });

    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);
    // Not the full-screen placeholder: the title and the old figure stay.
    // The title alone in its element: the balance figure also says TriciCoin.
    expect(
      Array.from(document.querySelectorAll('*')).some((el) => el.childElementCount === 0 && el.textContent === 'TriciCoin'),
    ).toBe(true);
    expect(screenText()).toContain(formatTriciCoin(5794));

    reload.resolve(balance(5594));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));
    expect(screenText()).not.toContain(formatTriciCoin(5794));
  });

  it('re-reads the balance when the app comes back to the foreground', async () => {
    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await mount(WalletScreen);

    // The gift came back while the app was in the background.
    walletApi.getBalance.mockResolvedValueOnce(balance(5594));
    await act(async () => { appComesToForeground(); });
    await settle();

    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain(formatTriciCoin(5594));
  });

  it('loads the next page of movements at the end of the list', async () => {
    // Pages like walletService.getTransactions(accountId, page, pageSize).
    const all = movements(25);
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.getTransactions.mockImplementation(async (_id: string, page: number, size: number) =>
      all.slice(page * size, page * size + size));
    await mount(WalletScreen);
    expect(screenText()).not.toContain('Movimiento 20');

    click('end-reached');
    await settle();
    // A page index, not an offset: 20 asked for rows 400-419.
    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 1, 20);
    expect(screenText()).toContain('Movimiento 24');
  });

  it('re-reads every page of movements already loaded', async () => {
    const all = movements(25);
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.getTransactions.mockImplementation(async (_id: string, page: number, size: number) =>
      all.slice(page * size, page * size + size));
    await mount(WalletScreen);
    click('end-reached');
    await settle();

    await act(async () => { focusScreen(); });
    await settle();

    expect(walletApi.getTransactions).toHaveBeenLastCalledWith('acc-1', 0, 40);
    expect(screenText()).toContain('Movimiento 0');
    expect(screenText()).toContain('Movimiento 24');
  });

  it('does not put back an older balance that answers after a newer one', async () => {
    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await mount(WalletScreen);

    const late = deferred<ReturnType<typeof balance>>();
    walletApi.getBalance.mockReturnValueOnce(late.promise);
    await act(async () => { focusScreen(); });
    walletApi.getBalance.mockResolvedValueOnce(balance(5594));
    click('pull-to-refresh');
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));

    late.resolve(balance(5794));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));
    expect(screenText()).not.toContain(formatTriciCoin(5794));
  });

  it('keeps what an older refresh read when the newer one fails', async () => {
    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await mount(WalletScreen);

    const focusRead = deferred<ReturnType<typeof balance>>();
    walletApi.getBalance.mockReturnValueOnce(focusRead.promise);
    await act(async () => { focusScreen(); });
    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    click('pull-to-refresh');
    await settle();

    focusRead.resolve(balance(5594));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));
  });
});
