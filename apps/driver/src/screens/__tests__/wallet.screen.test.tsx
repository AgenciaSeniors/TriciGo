// ============================================================
// Driver Credit tab (app/(tabs)/wallet.tsx), TG-97.
//
// QA Triciclo: 5,371 CUP, of which 1,446 came from a TriciCoin ride (anchor $1.48) and 3,925 from
// the approval bonus less commissions (unbacked_cup). The tab said "≈ $1.48 · valor protegido",
// as if the whole balance were worth $1.48. Approved on 6/12: the dollars of the whole balance at
// the day's rate and, apart, the protected part. The list also has to show the bonus, which only
// get_my_wallet_transactions (00729) returns.
// ============================================================

import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, screenText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { router } from 'expo-router';
import { i18n } from '@tricigo/i18n';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import { overGradients, textElement } from './renderedContrast';

// TG-100 round 2 (R3): the theme the screen reads, and each gradient writing
// the colours it received, so the hero test measures what really renders.
const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useColorScheme: () => theme.scheme,
}));
vi.mock('expo-linear-gradient', async () => {
  const { createElement: h } = await import('react');
  return {
    LinearGradient: ({ colors, children }: { colors: string[]; children?: import('react').ReactNode }) =>
      h('div', { 'data-gradient': JSON.stringify(colors) }, children),
  };
});

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';
const PROFILE = 'df000000-0000-4000-8000-000000000001';

let backend: FakeSupabase;

function wallet(opts: { anchorUsdCents: string | null; unbackedCup: number | null }) {
  backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
    json([{ available_balance: 5371, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]),
  );
  backend.onPath('/rest/v1/exchange_rates', (req) =>
    restRowsResponse(req, [{ id: 'r1', usd_cup_rate: 980, is_current: true, source: 'eltoque_api', fetched_at: '2026-12-06T12:00:00Z' }]),
  );
  backend.onPath('/rest/v1/wallet_accounts', (req) =>
    restRowsResponse(req, [{
      balance: 5371, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null,
      migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: opts.anchorUsdCents, unbacked_cup: opts.unbackedCup,
    }]),
  );
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () =>
    json([{
      id: 'tx-bonus', type: 'promo_credit', status: 'posted', reference_type: 'driver_approval_bonus',
      reference_id: null, description: '', metadata: null, created_by: null, idempotency_key: null,
      created_at: '2026-12-06T18:00:00Z',
      ledger_entries: [{ account_id: ACCOUNT, amount: 5000, balance_after: 5000 }],
    }]),
  );
  backend.onPath('/rest/v1/wallet_receipts', (req) => emptyRestResponse(req));
}

afterEach(() => vi.restoreAllMocks());

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
});

describe('driver Credit tab: commission coverage and ride details', () => {
  it.each([
    [1000, 'Alcanza para unos 8 viajes'],
    [50, 'Recarga para tu próximo viaje'],
    [0, null],
    [-50, null],
  ] as const)('shows coverage for a balance of %s CUP', async (balance, coverage) => {
    wallet({ anchorUsdCents: null, unbackedCup: balance });
    useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
    backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
      json([{ available_balance: balance, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]),
    );
    const final = (commission_amount: number) => [{ snapshot_type: 'final', commission_amount }];
    const rides = [
      { status: 'canceled', ride_pricing_snapshots: final(1000) },
      { status: 'completed', ride_pricing_snapshots: [{ snapshot_type: 'estimate', commission_amount: 1000 }] },
      { status: 'completed', ride_pricing_snapshots: final(0) },
      { status: 'disputed', ride_pricing_snapshots: final(123) },
      ...Array.from({ length: 9 }, () => ({ status: 'completed', ride_pricing_snapshots: final(123) })),
      { status: 'completed', ride_pricing_snapshots: final(1000) },
    ];
    backend.onPath('/rest/v1/rides', (req) => {
      const params = new URL(`http://x${req.path}`).searchParams;
      const statuses = params.get('status')?.slice(4, -1).split(',') ?? [];
      return restRowsResponse(req, rides.filter((ride) => statuses.includes(ride.status)));
    });

    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Bono'));
    if (coverage) {
      await waitFor(() => expect(screenText()).toContain(coverage));
    } else {
      expect(screenText()).not.toMatch(/Alcanza para|Recarga para tu próximo viaje/);
    }
    const request = backend.requests.find((r) => r.path.startsWith('/rest/v1/rides'))!;
    const params = new URL(`http://x${request.path}`).searchParams;
    expect(params.get('status')).toBe('in.(completed,disputed)');
    expect(params.get('driver_id')).toBe(`eq.${PROFILE}`);
    expect(params.get('limit')).toBe('30');
  });

  it('reads the commission again when the app comes back to the foreground (review R1)', async () => {
    const listeners: Array<(state: AppStateStatus) => void> = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.push(listener);
      return { remove: vi.fn() };
    });
    wallet({ anchorUsdCents: null, unbackedCup: 1000 });
    useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
    backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
      json([{ available_balance: 1000, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]),
    );
    let commission = 123;
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, Array.from({ length: 10 }, () => ({
      status: 'completed', ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: commission }],
    }))));

    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Alcanza para unos 8 viajes'));
    const ridesReads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides')).length;
    const before = ridesReads();

    commission = 250;
    await act(async () => {
      for (const listener of listeners) listener('background');
      for (const listener of listeners) listener('active');
    });
    await waitFor(() => expect(screenText()).toContain('Alcanza para unos 4 viajes'));
    expect(ridesReads()).toBeGreaterThan(before);
  });

  it('shows cash collected and opens the ride from its commission', async () => {
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    const rideId = 'ride-tg111-wallet';
    const date = '2026-12-10T12:11:00Z';
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([{
      id: 'commission', type: 'commission', status: 'posted', reference_type: 'ride', reference_id: rideId,
      created_at: date, ledger_entries: [{ account_id: ACCOUNT, amount: -123 }],
    }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
      id: rideId, created_at: date, completed_at: null,
      dropoff_address: 'Parque Central', payment_method: 'cash', final_fare_cup: 820,
    }]));
    await renderScreen(WalletScreen);
    const row = await waitFor(() => getButton(/Comisión.*Viaje a Parque Central.*10 dic.*8:11/));
    expect(row.textContent).toContain('Cobrado en efectivo 820 CUP');
    expect(row.textContent).toContain('−123 CUP');
    await press(row);
    expect(router.push).toHaveBeenCalledWith(`/trip/${rideId}`);
  });
});

describe('driver Credit tab: the dollar line under the balance', () => {
  it.each([
    ['es', 'Entró', 'Salió'],
    ['en', 'In', 'Out'],
    ['pt', 'Entrou', 'Saiu'],
  ])('%s labels all credits and debits without calling them earnings', async (language, incoming, outgoing) => {
    await i18n.changeLanguage(language);
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(getByText(incoming).parentElement!.textContent).toContain('6,446 CUP'), 2000);
    expect(getByText(outgoing).parentElement!.textContent).toContain('1,075 CUP');
  });

  it('part of the balance anchored: the whole balance in dollars, and the protected part apart', async () => {
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 5.48 USD · 1.48 USD con valor protegido'));
    expect(screenText()).not.toMatch(/[$↗]/);
  });

  it('no anchor: only the equivalent', async () => {
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 5.48 USD'));
    expect(screenText()).not.toContain('valor protegido');
  });

  it('the whole balance anchored: says so without a second amount', async () => {
    wallet({ anchorUsdCents: '548.0000', unbackedCup: 0 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 5.48 USD · con valor protegido'));
  });

  it('lists the approval bonus, which the old direct read never returned', async () => {
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('+5,000'));
    expect(screenText()).toContain('Bono');
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_my_wallet_transactions'))).toBe(true);
  });
});

// TG-100 round 2 (R3): the dollar line on the hero, measured on what renders:
// its painted colour over every stop of the card's gradient, alone and under
// the orange glow at its strongest.
describe.each(['light', 'dark'] as const)('driver Credit tab: the hero dollar line, %s theme', (mode) => {
  afterEach(() => { theme.scheme = 'light'; });

  it('reads at 4.5:1 or more on the card and under its glow', async () => {
    theme.scheme = mode;
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);
    const line = await waitFor(() => textElement('≈ 5.48 USD · 1.48 USD con valor protegido'));
    const { ratio, detail, gradients } = overGradients(line);
    expect(gradients.length, JSON.stringify(gradients)).toBe(2);
    expect(ratio, `${mode}: ${detail}`).toBeGreaterThanOrEqual(4.5);
  });
});
