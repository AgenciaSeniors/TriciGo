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
import { cleanupScreens, inAct } from '@tricigo/screen-test/dom';
import { SCREEN_TEST_TIMEOUT_MS } from '@tricigo/screen-test/native';
import { formatTriciCoin } from '@tricigo/utils';

// It mounts whole screens: with the machine loaded one passed vitest's 5 s.
vi.setConfig({ testTimeout: SCREEN_TEST_TIMEOUT_MS });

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
  getMovements: vi.fn(),
  /** What getMovements answers, as (account, page, rows asked for): see the first beforeEach. */
  historyPage: vi.fn(),
  getMonthRideValue: vi.fn(),
  getReceipts: vi.fn(),
  getReceiptSignedUrl: vi.fn(),
}));
const paymentApi = vi.hoisted(() => ({
  createRechargeIntent: vi.fn(),
  pollIntentStatus: vi.fn(),
  getRechargeShortfall: vi.fn(async () => 0),
}));

vi.mock('react-native', async () => (await import('./tabScreenStubs')).reactNativeStub);
vi.mock('expo-router', async () => (await import('./tabScreenStubs')).expoRouterStub);
vi.mock('@tricigo/i18n', async () => (await import('./tabScreenStubs')).i18nStub);
vi.mock('@/stores/auth.store', async () => (await import('./tabScreenStubs')).authStoreStub);
// Focus/paging tests keep the bar visible. The real store imports native
// notifications; visibility transitions are covered by tabBarBottomEdge.
vi.mock('@/stores/ride.store', () => ({
  useRideStore: (selector: (state: { flowStep: string }) => unknown) => selector({ flowStep: 'idle' }),
}));
vi.mock('@/stores/theme.store', async () => (await import('./tabScreenStubs')).themeStoreStub);
vi.mock('@/hooks/useTokens', async () => {
  const s = await import('./tabScreenStubs');
  return { useTokens: () => s.tokensStub };
});

vi.mock('@tricigo/ui/Screen', async () => ({
  Screen: (await import('./tabScreenStubs')).stub(),
  SCREEN_EDGES_NO_BOTTOM: ['top', 'left', 'right'],
}));
vi.mock('@tricigo/ui/Text', async () => ({ Text: (await import('./tabScreenStubs')).stub('span') }));
vi.mock('@tricigo/ui/Button', async () => ({
  Button: (await import('./tabScreenStubs')).ButtonStub,
  buttonDisabledColors: { light: {}, dark: {} },
}));
vi.mock('@tricigo/ui/BottomSheet', async () => ({ BottomSheet: (await import('./tabScreenStubs')).BottomSheetStub }));
vi.mock('@tricigo/ui/useRevealFocusedField', () => ({ scrollToView: () => {} }));
vi.mock('@tricigo/ui/Input', async () => ({ Input: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/Skeleton', async () => ({ SkeletonListItem: (await import('./tabScreenStubs')).stub('div', 'skeleton') }));
vi.mock('@tricigo/ui/AnimatedCard', async () => {
  const s = await import('./tabScreenStubs');
  return { AnimatedCard: s.stub(), StaggeredList: s.stub() };
});
vi.mock('@tricigo/ui/motion', async () => ({ SuccessOverlay: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/EmptyState', async () => ({ EmptyState: (await import('./tabScreenStubs')).StateStub }));
vi.mock('@tricigo/ui/ErrorState', async () => ({ ErrorState: (await import('./tabScreenStubs')).ErrorStateStub }));
vi.mock('@tricigo/ui/StatusBadge', async () => ({ StatusBadge: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/RouteSummary', async () => ({ RouteSummary: (await import('./tabScreenStubs')).stub() }));
vi.mock('@tricigo/ui/CardCountry', async () => {
  const s = await import('./tabScreenStubs');
  return { CardCountryField: s.stub(), CardCountryPicker: s.stub() };
});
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
vi.mock('@tricigo/api/services/exchange-rate', () => ({ exchangeRateService: { getUsdCupRate: vi.fn(async () => 500), getConfirmedUsdCupRate: vi.fn(async () => 500), getConfirmedRate: vi.fn(async () => ({ rate: 500, fromElToque: true })) } }));
vi.mock('@tricigo/api/services/payment', () => ({ paymentService: paymentApi }));

import { authService } from '@tricigo/api/services/auth';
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
    await inAct(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
}

async function mount(screen: ComponentType): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await inAct(async () => { root!.render(createElement(screen)); });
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
  for (const fn of [...Object.values(rideApi), ...Object.values(walletApi), ...Object.values(paymentApi)]) fn.mockReset();
  walletApi.getMonthRideValue.mockResolvedValue(null);
  // The history of walletService.getMovements over historyPage: a full page says that more follow.
  walletApi.getMovements.mockImplementation(async ({ accountId, cursor, limit }: { accountId: string; cursor: { offset: number } | null; limit: number }) => {
    const offset = cursor?.offset ?? 0;
    const items = (await walletApi.historyPage(accountId, offset / 20, limit)) as unknown[];
    return { items, next: items.length >= limit ? { offset: offset + limit } : null, degraded: false };
  });
  resetScreenStubs();
  // A recharge starts with the country of the phone the session proved (TG-491).
  vi.spyOn(authService, 'getConfirmedPhone').mockResolvedValue('+5350000001');
  vi.spyOn(authService, 'onSessionChange').mockReturnValue(() => {});
});

afterEach(async () => {
  // A test that ran out of time goes on: its act() would hold back the screen of the next one.
  await cleanupScreens();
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

    await inAct(async () => { focusScreen(); });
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
    await inAct(async () => { focusScreen(); });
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
      await inAct(async () => { focusScreen(); });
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
    await inAct(async () => { returnToScreen(); });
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
    await inAct(async () => { focusScreen(); });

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
    await inAct(async () => { appComesToForeground(); });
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
    await inAct(async () => { focusScreen(); });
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
    await inAct(async () => { focusScreen(); });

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
    await inAct(async () => { focusScreen(); });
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
    await inAct(async () => { focusScreen(); });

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
    account_id: 'acc-1',
    transaction_id: `tx-${from + i}`,
    txn_type: 'transfer_out',
    kind: 'gift',
    net_amount: -100,
    gift_note: `Movimiento ${from + i}`,
    created_at: '2026-11-23T14:00:00Z',
    ride_id: null,
    payment_intent_id: null,
  }));
}

describe('TriciCoin (native) on focus', () => {
  beforeEach(() => {
    walletApi.ensureAccount.mockResolvedValue(undefined);
    walletApi.getAccount.mockResolvedValue({ id: 'acc-1' });
    walletApi.historyPage.mockResolvedValue([]);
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
    await inAct(async () => { returnToScreen(); });
    await settle();
    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);

    initial.resolve(balance(5794));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));
    expect(screenText()).not.toContain(formatTriciCoin(5794));
    expect(walletApi.historyPage).toHaveBeenCalledTimes(2);
  });

  it('keeps a page loaded while a focus refresh of the first page was pending', async () => {
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.historyPage.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);

    const focusRead = deferred<unknown[]>();
    walletApi.historyPage.mockReturnValueOnce(focusRead.promise);
    await inAct(async () => { focusScreen(); });
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 0, 20);

    walletApi.historyPage.mockResolvedValueOnce(movements(20, 20));
    click('end-reached');
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 1, 20);
    expect(screenText()).toContain('Movimiento 39');

    focusRead.resolve(movements(20));
    await settle();
    expect(screenText()).toContain('Movimiento 0');
    expect(screenText()).toContain('Movimiento 39');

    walletApi.historyPage.mockResolvedValueOnce(movements(40));
    await inAct(async () => { focusScreen(); });
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 0, 40);
    expect(screenText()).toContain('Movimiento 39');
  });

  it('keeps a page completed before a newer focus refresh answers, while applying its balance', async () => {
    walletApi.getBalance.mockResolvedValue(balance(5594)).mockResolvedValueOnce(balance(5794));
    walletApi.historyPage.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);

    const nextPage = deferred<unknown[]>();
    walletApi.historyPage.mockReturnValueOnce(nextPage.promise);
    click('end-reached');
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 1, 20);

    const focusRead = deferred<unknown[]>();
    walletApi.historyPage.mockReturnValueOnce(focusRead.promise);
    await inAct(async () => { focusScreen(); });
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 0, 20);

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
    walletApi.historyPage.mockResolvedValueOnce(movements(20));
    click('pull-to-refresh');
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 0, 20);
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
    await inAct(async () => { focusScreen(); });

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
    await inAct(async () => { appComesToForeground(); });
    await settle();

    expect(walletApi.getBalance).toHaveBeenCalledTimes(2);
    expect(screenText()).toContain(formatTriciCoin(5594));
  });

  it('loads the next page of movements at the end of the list', async () => {
    const all = movements(25);
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.historyPage.mockImplementation(async (_id: string, page: number, size: number) =>
      all.slice(page * size, page * size + size));
    await mount(WalletScreen);
    expect(screenText()).not.toContain('Movimiento 20');

    click('end-reached');
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 1, 20);
    expect(screenText()).toContain('Movimiento 24');
  });

  it('re-reads every page of movements already loaded', async () => {
    const all = movements(25);
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.historyPage.mockImplementation(async (_id: string, page: number, size: number) =>
      all.slice(page * size, page * size + size));
    await mount(WalletScreen);
    click('end-reached');
    await settle();

    await inAct(async () => { focusScreen(); });
    await settle();

    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 0, 40);
    expect(screenText()).toContain('Movimiento 0');
    expect(screenText()).toContain('Movimiento 24');
  });

  it('does not put back an older balance that answers after a newer one', async () => {
    walletApi.getBalance.mockResolvedValueOnce(balance(5794));
    await mount(WalletScreen);

    const late = deferred<ReturnType<typeof balance>>();
    walletApi.getBalance.mockReturnValueOnce(late.promise);
    await inAct(async () => { focusScreen(); });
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
    await inAct(async () => { focusScreen(); });
    walletApi.getBalance.mockRejectedValueOnce(new Error('Network request failed'));
    click('pull-to-refresh');
    await settle();

    focusRead.resolve(balance(5594));
    await settle();
    expect(screenText()).toContain(formatTriciCoin(5594));
  });
});

// ── Review findings on the round 9 fixes ────────────────────

/** How many text nodes on screen read exactly `text`. */
function countText(text: string): number {
  return Array.from(host.querySelectorAll('span, p')).filter((el) => el.textContent === text).length;
}

function hasButton(label: string): boolean {
  return Array.from(host.querySelectorAll('button')).some((b) => b.textContent === label);
}

/** Clicks the element that reads `text` (a Pressable stub is a div). */
function clickText(text: string): void {
  const el = Array.from(host.querySelectorAll('span')).find((e) => e.textContent === text);
  if (!el) throw new Error(`no text "${text}" on screen`);
  act(() => { (el as HTMLElement).click(); });
}

describe('Mis viajes (native) load errors and paging', () => {
  beforeEach(() => {
    rideApi.getScheduledRides.mockResolvedValue([]);
  });

  it('"Reintentar" loads the history again when the first load failed', async () => {
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    await mount(RidesScreen);
    expect(screenText()).toContain('Error al cargar viajes');

    const retry = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(retry.promise);
    click('Reintentar');
    await settle();
    // Page 0 again: setting it to 0 did not re-run the history query, and the
    // rider saw "Aún no has hecho viajes".
    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(2);
    expect(rideApi.getRideHistoryFiltered).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, pageSize: 20 }));
    expect(host.querySelector('[data-testid="skeleton"]')).not.toBeNull();

    retry.resolve([ride('a', 'Capitolio')]);
    await settle();
    expect(screenText()).toContain('Capitolio');
    expect(screenText()).not.toContain('Aún no has hecho viajes');
  });

  // TG-390: it used to replace the 20 rides with the error and start over.
  it('"Reintentar" after a failed "load more" keeps the rides and reads that page once', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    click('rides_history.load_more');
    await settle();
    expect(screenText()).not.toContain('Error al cargar viajes');
    expect(countRows()).toBe(20);

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(5, 20));
    click('Reintentar');
    await settle();
    expect(rideApi.getRideHistoryFiltered).toHaveBeenCalledTimes(3);
    expect(rideApi.getRideHistoryFiltered).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 20 }));
    expect(countRows()).toBe(25);
    expect(hasButton('Reintentar')).toBe(false);
  });

  it('a return to the screen after a failed "load more" reads both pages and takes the notice away', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    click('rides_history.load_more');
    await settle();
    expect(hasButton('Reintentar')).toBe(true);

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(25));
    await inAct(async () => { focusScreen(); });
    await settle();
    expect(rideApi.getRideHistoryFiltered).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, pageSize: 40 }));
    expect(countRows()).toBe(25);
    expect(hasButton('Reintentar')).toBe(false);
  });

  it('does not repeat a ride when a new one landed on top between two pages', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);

    // A ride ended in between: rows shifted down by one, so the page at offset
    // 20 starts with the last ride already on screen.
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20, 19));
    click('rides_history.load_more');
    await settle();

    expect(countText('Recogida 19')).toBe(1);
    expect(countText('Recogida 38')).toBe(1);
    expect(countRows()).toBe(39);
    // The page came back full, so there may be more: the button stays.
    expect(hasButton('rides_history.load_more')).toBe(true);

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(5, 39));
    click('rides_history.load_more');
    await settle();
    expect(rideApi.getRideHistoryFiltered).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 20 }));
    expect(countRows()).toBe(44);
    expect(hasButton('rides_history.load_more')).toBe(false);
  });

  it('shows a disputed ride as "En disputa", not as cancelled', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('d', 'Capitolio', { status: 'disputed' })]);
    await mount(RidesScreen);
    expect(screenText()).toContain('Capitolio');
    expect(screenText()).toContain('En disputa');
    expect(screenText()).not.toContain('rides_history.canceled');
  });
});

/** The ride rows on screen: each one shows its pickup address. */
function countRows(): number {
  return Array.from(host.querySelectorAll('span')).filter((el) => /^Recogida \d+$/.test(el.textContent ?? '')).length;
}

describe('TriciCoin (native) receipt after a recharge', () => {
  const INTENT = 'pi-1';
  const RECEIPT = { payment_intent_id: INTENT, receipt_no: 'R-0001', pdf_storage_path: 'receipts/pi-1.pdf' };
  const rechargeTxn = {
    account_id: 'acc-1',
    transaction_id: 'tx-recharge',
    txn_type: 'recharge',
    kind: 'recharge',
    net_amount: 10000,
    gift_note: null,
    created_at: '2026-11-23T14:00:00Z',
    ride_id: null,
    payment_intent_id: INTENT,
  };

  beforeEach(() => {
    walletApi.ensureAccount.mockResolvedValue(undefined);
    walletApi.getAccount.mockResolvedValue({ id: 'acc-1' });
    walletApi.getBalance.mockResolvedValue(balance(15794));
    walletApi.historyPage.mockResolvedValue([rechargeTxn]);
    paymentApi.createRechargeIntent.mockResolvedValue({ redirectUrl: 'https://pay.example/x', intentId: INTENT, amountCupCredited: 10000 });
    paymentApi.pollIntentStatus.mockResolvedValue({ status: 'completed' });
  });

  it('a refresh on focus that read the receipts before the PDF existed does not hide "Comprobante"', async () => {
    // The full reads (limit 100) answer from a queue; the post-recharge poller
    // (limit 5) finds the receipt on its first try.
    const fullReads: Array<() => Promise<unknown[]>> = [
      async () => [], // first load
      async () => [], // the fetch right after the recharge
    ];
    const lateRead = deferred<unknown[]>();
    fullReads.push(() => lateRead.promise); // the refresh on focus
    walletApi.getReceipts.mockImplementation(async (_userId: string, limit: number) =>
      limit === 5 ? [RECEIPT] : (fullReads.shift() ?? (async () => []))());

    await mount(WalletScreen);
    clickText('wallet.recharge');
    click('Pagar con tarjeta');
    await settle();
    expect(paymentApi.pollIntentStatus).toHaveBeenCalledTimes(1);
    expect(walletApi.getReceipts).toHaveBeenCalledTimes(2);

    // The rider comes back to the tab while the PDF is still being made: this
    // read finds no receipt yet and answers late.
    await inAct(async () => { focusScreen(); });
    await settle();
    expect(walletApi.getReceipts).toHaveBeenCalledTimes(3);

    // The poller's first try, 2 s after the recharge.
    await inAct(async () => { await new Promise((r) => setTimeout(r, 2100)); });
    await settle();
    expect(walletApi.getReceipts).toHaveBeenLastCalledWith(USER_ID, 5);
    expect(screenText()).toContain('Comprobante R-0001');

    lateRead.resolve([]);
    await settle();
    expect(screenText()).toContain('Comprobante R-0001');
  });
});

// ── Findings of the zone reviews on the fixes above ─────────

/**
 * Everything React put on screen while `fn` ran, including what a later
 * commit inside the same act() took away again: a state the rider sees for
 * one frame is still a state they see.
 */
function renderedDuring(fn: () => void): string {
  const observer = new MutationObserver(() => undefined);
  observer.observe(host, { childList: true, subtree: true, characterData: true });
  fn();
  const records = observer.takeRecords();
  observer.disconnect();
  return records
    .flatMap((r) => [...Array.from(r.addedNodes)].map((n) => n.textContent ?? ''))
    .join(' | ');
}

describe('Mis viajes (native) review findings', () => {
  beforeEach(() => {
    rideApi.getScheduledRides.mockResolvedValue([]);
  });

  it('"Reintentar" after an offline first load also brings back the scheduled rides', async () => {
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    rideApi.getScheduledRides.mockRejectedValueOnce(new Error('Network request failed'));
    await mount(RidesScreen);
    expect(screenText()).toContain('Error al cargar viajes');

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce([ride('a', 'Capitolio')]);
    rideApi.getScheduledRides.mockResolvedValue([
      ride('s', 'Coppelia', { status: 'searching', is_scheduled: true, scheduled_at: '2026-12-01T15:00:00Z' }),
    ]);
    click('Reintentar');
    await settle();
    expect(screenText()).toContain('Capitolio');
    expect(screenText()).toContain('VIAJES PROGRAMADOS');
  });

  it('"Reintentar" goes straight to the skeleton, never to "Aún no has hecho viajes"', async () => {
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    await mount(RidesScreen);

    rideApi.getRideHistoryFiltered.mockReturnValueOnce(deferred<unknown[]>().promise);
    const shown = renderedDuring(() => click('Reintentar'));
    expect(shown).not.toContain('Aún no has hecho viajes');
    expect(host.querySelector('[data-testid="skeleton"]')).not.toBeNull();
  });

  it('a second tap on "load more" while the page is loading does not skip a page', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);
    const next = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(next.promise);
    click('rides_history.load_more');
    click('rides_history.load_more');
    await settle();
    next.resolve(rides(20, 20));
    await settle();
    const pages = rideApi.getRideHistoryFiltered.mock.calls.map((c) => (c[0] as { page: number }).page);
    expect(pages).toEqual([0, 1]);
    expect(countRows()).toBe(40);
  });
});

// The cross-review of #1274: with the next page still pending, a reload on focus that failed
// freed "load more", which asked for the page after it. The pending one was then dropped, and 20
// rides were missing.
describe('Mis viajes (native) paging next to a reload', () => {
  beforeEach(() => {
    rideApi.getScheduledRides.mockResolvedValue([]);
  });

  const askedPages = () =>
    rideApi.getRideHistoryFiltered.mock.calls.map((c) => c[0] as { page: number; pageSize: number }).map((q) => `${q.page}x${q.pageSize}`);
  const tapLoadMore = () => {
    const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'rides_history.load_more');
    act(() => { button?.click(); });
  };
  const rowNumbers = () =>
    Array.from(host.querySelectorAll('span')).map((e) => /^Recogida (\d+)$/.exec(e.textContent ?? '')?.[1]).filter(Boolean).map(Number);
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

  it.each(['focus', 'pull-to-refresh'])('a %s that fails with a page pending does not let the next one skip it', async (how) => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);

    const second = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(second.promise);
    tapLoadMore();
    await settle();
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    if (how === 'focus') await inAct(async () => { focusScreen(); });
    else click(how);
    await settle();
    tapLoadMore();
    await settle();
    expect(askedPages()).toEqual(['0x20', '1x20', '0x40']);

    second.resolve(rides(20, 20));
    await settle();
    expect(rowNumbers()).toEqual(upTo(40));

    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(5, 40));
    tapLoadMore();
    await settle();
    expect(askedPages().at(-1)).toBe('2x20');
    expect(rowNumbers()).toEqual(upTo(45));
  });

  it('a reload that answers with the pending page in it lets the list go on', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);
    const second = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(second.promise);
    tapLoadMore();
    await settle();
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(40));
    await inAct(async () => { focusScreen(); });
    await settle();
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(5, 40));
    tapLoadMore();
    await settle();
    second.reject(new Error('Network request failed'));
    await settle();
    expect(rowNumbers()).toEqual(upTo(45));
    expect(screenText()).not.toContain('Error al cargar viajes');
  });

  it('two taps in the same frame ask for one page', async () => {
    rideApi.getRideHistoryFiltered.mockResolvedValueOnce(rides(20));
    await mount(RidesScreen);
    rideApi.getRideHistoryFiltered.mockResolvedValue(rides(20, 20));
    const button = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'rides_history.load_more')!;
    act(() => { button.click(); button.click(); });
    await settle();
    expect(askedPages()).toEqual(['0x20', '1x20']);
    expect(rowNumbers()).toEqual(upTo(40));
  });

  it('a reload that fails during the first load leaves the skeleton, not "Aún no has hecho viajes"', async () => {
    const first = deferred<unknown[]>();
    rideApi.getRideHistoryFiltered.mockReturnValueOnce(first.promise);
    await mount(RidesScreen);
    rideApi.getRideHistoryFiltered.mockRejectedValueOnce(new Error('Network request failed'));
    await inAct(async () => { focusScreen(); });
    await settle();
    expect(screenText()).not.toContain('Aún no has hecho viajes');
    expect(host.querySelector('[data-testid="skeleton"]')).not.toBeNull();
    first.resolve(rides(3));
    await settle();
    expect(rowNumbers()).toEqual(upTo(3));
  });
});

describe('TriciCoin (native) paging next to a reload', () => {
  const shownMovements = () =>
    Array.from(host.querySelectorAll('span, p')).map((e) => /^Movimiento (\d+)$/.exec(e.textContent ?? '')?.[1]).filter(Boolean).map(Number);
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
  const askedPages = () => walletApi.historyPage.mock.calls.map((c) => `${c[1]}x${c[2]}`);

  beforeEach(() => {
    walletApi.ensureAccount.mockResolvedValue(undefined);
    walletApi.getAccount.mockResolvedValue({ id: 'acc-1' });
    walletApi.getReceipts.mockResolvedValue([]);
    walletApi.getBalance.mockResolvedValue(balance(5794));
  });

  it('a reload that fails with a page pending does not let the next one skip it', async () => {
    walletApi.historyPage.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);
    const second = deferred<unknown[]>();
    walletApi.historyPage.mockReturnValueOnce(second.promise);
    click('end-reached');
    await settle();
    walletApi.historyPage.mockRejectedValueOnce(new Error('Network request failed'));
    await inAct(async () => { focusScreen(); });
    await settle();
    click('end-reached');
    await settle();
    expect(askedPages()).toEqual(['0x20', '1x20', '0x20']);
    second.resolve(movements(20, 20));
    await settle();
    expect(shownMovements()).toEqual(upTo(40));
  });

  it('a page that lands after a pull cut the list back does not leave a gap', async () => {
    walletApi.historyPage.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);
    walletApi.historyPage.mockResolvedValueOnce(movements(20, 20));
    click('end-reached');
    await settle();
    expect(shownMovements()).toEqual(upTo(40));

    const pull = deferred<unknown[]>();
    const third = deferred<unknown[]>();
    walletApi.historyPage.mockReturnValueOnce(pull.promise);
    click('pull-to-refresh');
    await settle();
    walletApi.historyPage.mockReturnValueOnce(third.promise);
    click('end-reached');
    await settle();
    pull.resolve(movements(20));
    await settle();
    third.resolve(movements(20, 40));
    await settle();
    expect(shownMovements()).toEqual(upTo(20));

    walletApi.historyPage.mockResolvedValueOnce(movements(20, 20));
    click('end-reached');
    await settle();
    expect(askedPages().at(-1)).toBe('1x20');
    expect(shownMovements()).toEqual(upTo(40));
  });
});

describe('TriciCoin (native) review findings', () => {
  beforeEach(() => {
    walletApi.ensureAccount.mockResolvedValue(undefined);
    walletApi.getAccount.mockResolvedValue({ id: 'acc-1' });
    walletApi.historyPage.mockResolvedValue([]);
    walletApi.getReceipts.mockResolvedValue([]);
  });

  it('does not repeat a movement when a new one landed on top between two pages', async () => {
    walletApi.getBalance.mockResolvedValue(balance(5794));
    walletApi.historyPage.mockResolvedValueOnce(movements(20));
    await mount(WalletScreen);

    // A ride payment landed in between: the page at offset 20 starts with the
    // last movement already on screen. In a wallet, a repeated debit reads as
    // a double charge.
    walletApi.historyPage.mockResolvedValueOnce(movements(20, 19));
    click('end-reached');
    await settle();
    expect(countText('Movimiento 19')).toBe(1);
    expect(countText('Movimiento 38')).toBe(1);

    // The page came back full, so the next one is still read.
    walletApi.historyPage.mockResolvedValueOnce(movements(3, 39));
    click('end-reached');
    await settle();
    expect(walletApi.historyPage).toHaveBeenLastCalledWith('acc-1', 2, 20);
    expect(countText('Movimiento 41')).toBe(1);
  });
});
