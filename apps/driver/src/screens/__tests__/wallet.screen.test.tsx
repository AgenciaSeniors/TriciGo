// ============================================================
// Driver Credit tab (app/(tabs)/wallet.tsx), TG-97.
//
// QA Triciclo: 5,371 CUP, of which 1,446 came from a TriciCoin ride (anchor $1.48) and 3,925 from
// the approval bonus less commissions (unbacked_cup). The tab said "≈ $1.48 · valor protegido",
// as if the whole balance were worth $1.48. Approved on 6/12: the dollars of the whole balance at
// the day's rate and, apart, the protected part. The list also has to show the bonus, which only
// get_my_wallet_transactions (00729) returns.
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, screenText, renderScreen, waitFor, queryAllByText } from '@tricigo/screen-test/dom';
import { sideMargin } from '@tricigo/screen-test/brand-layout';
import { SCREEN_GUTTER } from '@tricigo/theme';
import { exchangeRateService } from '@tricigo/api/services/exchange-rate';
import { router } from 'expo-router';
import { i18n } from '@tricigo/i18n';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { tr } from '@tricigo/screen-test/i18n';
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
import { contrast, hex, over, parseColor } from './support/nativewindColors';

// The theme and the text size the screen reads.
const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark', text: 1 }));
vi.mock('react-native', async (importOriginal) => {
  const real = await importOriginal<typeof import('react-native')>();
  return { ...real, useColorScheme: () => theme.scheme, useWindowDimensions: () => ({ ...real.useWindowDimensions(), fontScale: theme.text }) };
});

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-gradient': '' }, children),
}));

const output = vi.hoisted(() => ({ write: vi.fn(), share: vi.fn() }));
vi.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'memory://test/', EncodingType: { UTF8: 'utf8' }, writeAsStringAsync: output.write,
}));
vi.mock('expo-sharing', () => ({ shareAsync: output.share }));

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';
const PROFILE = 'df000000-0000-4000-8000-000000000001';

let backend: FakeSupabase;

function wallet(opts: { anchorUsdCents: string | null; unbackedCup: number | null; debtCup?: number }) {
  backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
    json([{ available_balance: 5371, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]),
  );
  backend.onPath('/rest/v1/exchange_rates', (req) =>
    restRowsResponse(req, [{ id: 'r1', usd_cup_rate: 980, is_current: true, source: 'eltoque_api', fetched_at: '2026-12-06T12:00:00Z' }]),
  );
  backend.onPath('/rest/v1/wallet_accounts', (req) =>
    restRowsResponse(req, [{
      balance: 5371, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null,
      migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: opts.anchorUsdCents, unbacked_cup: opts.unbackedCup, debt_cup: opts.debtCup,
    }]),
  );
  // The original tests exercise the supported fallback on deployments before 00778.
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json({ code: 'PGRST202' }, { status: 404 }));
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
  theme.scheme = 'light';
  backend = installFakeSupabase();
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
});

it.each(['light', 'dark'] as const)('keeps pressed gift and recharge labels at AA contrast in %s', async (scheme) => {
  theme.scheme = scheme;
  wallet({ anchorUsdCents: null, unbackedCup: 5371 });
  await renderScreen(WalletScreen);
  const gift = await waitFor(() => getButton(tr('wallet.gift', { ns: 'driver' })));
  const recharge = getButton(tr('wallet.recharge_a11y', { ns: 'driver' }));

  for (const [button, key] of [[gift, 'gift'], [recharge, 'recharge']] as const) {
    await act(async () => {
      button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1 }));
      // react-native-web activates the pressed state after 50 ms.
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    try {
      const label = getByText(tr(`wallet.${key}`, { ns: 'driver' }));
      // What the finger sees: the fill of the touch, over the button's own colour.
      const resting = parseColor(getComputedStyle(button).backgroundColor)!;
      const fill = Array.from(button.querySelectorAll('*')).map((el) => getComputedStyle(el)).find((css) => css.position === 'absolute' && /^rgb/.test(css.backgroundColor));
      const background = fill ? over(parseColor(fill.backgroundColor)!, resting) : resting;
      if (button === gift) expect.soft(contrast(background, resting), `gift changes its fill in ${scheme}`).toBeGreaterThan(1.15);
      let opacity = 1;
      for (let node: HTMLElement | null = label; node && button.contains(node); node = node.parentElement) {
        opacity *= Number(getComputedStyle(node).opacity || 1);
      }
      const color = parseColor(getComputedStyle(label).color)!;
      const painted = over({ ...color, a: color.a * opacity }, background);
      expect.soft(contrast(painted, background), `${key} pressed in ${scheme}`).toBeGreaterThanOrEqual(4.5);
      // iOS has no ripple: the pressed action must still show it was touched. The content
      // scales, from the children function; the button's box stays put (TG-150).
      let scaled = '';
      for (let node: HTMLElement | null = label; node && node !== button; node = node.parentElement) {
        scaled += ` ${getComputedStyle(node).transform}`;
      }
      expect.soft(scaled, `${key} pressed feedback`).toContain('scale(0.96)');
      expect.soft(getComputedStyle(button).transform, `${key} box`).not.toContain('scale');
    } finally {
      await act(async () => {
        button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      });
    }
  }
});

it('gives recharge and gift equal width with space between them and a stronger recharge fill', async () => {
  wallet({ anchorUsdCents: null, unbackedCup: 5371 });
  await renderScreen(WalletScreen);
  const recharge = await waitFor(() => getButton(tr('wallet.recharge_a11y', { ns: 'driver' })));
  const gift = getButton(tr('wallet.gift', { ns: 'driver' }));
  const row = recharge.parentElement!;
  const rechargeStyle = getComputedStyle(recharge);
  const giftStyle = getComputedStyle(gift);
  expect(gift.parentElement).toBe(row);
  expect(getComputedStyle(row).flexDirection).toBe('row');
  expect(Number.parseFloat(getComputedStyle(row).gap)).toBeGreaterThan(0);
  expect(rechargeStyle.flexGrow).toBe('1');
  expect(giftStyle.flexGrow).toBe(rechargeStyle.flexGrow);
  expect(giftStyle.flexBasis).toBe(rechargeStyle.flexBasis);
  expect(row.querySelector('[data-gradient]')).toBeNull();

  const rechargeFill = parseColor(rechargeStyle.backgroundColor)!;
  const giftFill = parseColor(giftStyle.backgroundColor)!;
  expect(hex(rechargeFill)).toBe(colors.brand.orange);
  expect(rechargeFill.a).toBe(1);
  expect(hex(giftFill)).not.toBe(colors.brand.orange);
  expect(giftFill.a).toBe(1);
  const rechargeLabel = getByText(tr('wallet.recharge', { ns: 'driver' }));
  const giftLabel = getByText(tr('wallet.gift', { ns: 'driver' }));
  const rechargeContrast = contrast(parseColor(getComputedStyle(rechargeLabel).color)!, rechargeFill);
  const giftContrast = contrast(parseColor(getComputedStyle(giftLabel).color)!, giftFill);
  expect(giftContrast).toBeGreaterThanOrEqual(4.5);
  expect(rechargeContrast).toBeGreaterThan(giftContrast);
});

const WIDEST = 84.8;
// jsdom measures nothing: the widths are Inter 700 at 15 with its letter spacing, and the row is what
// a phone leaves after the two margins of 16. "Recarregar" and "Presentear" are the widest labels.
it.each([
  [320, 1, false], [360, 1, false], [360, 1.3, false], [320, 1.3, true], [360, 2, true], [411, 2, true],
])('on a %i dp phone with text at %f no action breaks its label', async (phone, text, stacked) => {
  theme.text = text;
  try {
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    await renderScreen(WalletScreen);
    const recharge = await waitFor(() => getButton(tr('wallet.recharge_a11y', { ns: 'driver' })));
    const gift = getButton(tr('wallet.gift', { ns: 'driver' }));
    const row = getComputedStyle(recharge.parentElement!);
    const [a, b] = [recharge, gift].map((el) => getComputedStyle(el)) as [CSSStyleDeclaration, CSSStyleDeclaration];
    const px = (value: string) => Number.parseFloat(value) || 0;
    const room = phone - 64;
    const inside = (width: number) => width - px(a.paddingLeft) - px(a.paddingRight);
    expect(row.flexWrap).toBe('wrap');
    expect([a.flexGrow, a.flexBasis]).toEqual([b.flexGrow, b.flexBasis]);
    expect(2 * px(a.flexBasis) + px(row.columnGap || row.gap) > room).toBe(stacked);
    expect(inside(stacked ? room : (room - px(row.columnGap || row.gap)) / 2)).toBeGreaterThanOrEqual(WIDEST * text);
  } finally {
    theme.text = 1;
  }
});

it('paints the credit balance card with one solid surface', async () => {
  wallet({ anchorUsdCents: null, unbackedCup: 5371 });
  await renderScreen(WalletScreen);
  const label = await waitFor(() => getByText(tr('wallet.balance_label', { ns: 'driver' })));
  const card = label.parentElement!.parentElement!;
  expect(card.querySelector('[data-gradient]')).toBeNull();
  expect(hex(parseColor(getComputedStyle(card).backgroundColor)!)).toBe(cubanLight.bg.elev1);
});

// TG-489: elTOQUE's terms ask to be named as the source of its rate. Once, under the dollars it prices.
describe('driver Credit tab: the rate says it is from elTOQUE', () => {
  const SOURCE = 'Tasa informal de elTOQUE';
  beforeEach(() => exchangeRateService.invalidateCache());
  afterEach(() => exchangeRateService.invalidateCache());

  it('once, right under the dollars', async () => {
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    await renderScreen(WalletScreen);
    await waitFor(() => getByText(SOURCE));
    expect(queryAllByText(SOURCE)).toHaveLength(1);
    expect(getByText('≈ 5.48 USD').parentElement!.nextElementSibling).toBe(getByText(SOURCE));
  });

  it('not for a rate typed by an admin', async () => {
    wallet({ anchorUsdCents: null, unbackedCup: 5371 });
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ id: 'r1', usd_cup_rate: 980, is_current: true, source: 'manual' }]));
    await renderScreen(WalletScreen);
    await waitFor(() => getByText('≈ 5.48 USD'));
    expect(screenText()).not.toContain(SOURCE);
  });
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
      id: 'commission', created_by: DRIVER, type: 'commission', status: 'posted', reference_type: 'ride', reference_id: rideId,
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

  // TG-498: 5,371 are left of 20 dollars after a debt of 14,229 pesos. They do not keep their value in dollars.
  it('a debt beside the dollars: only the equivalent', async () => {
    wallet({ anchorUsdCents: '2000.0000', unbackedCup: 0, debtCup: 14229 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 5.48 USD'));
    expect(screenText()).not.toContain('valor protegido');
  });

  it('lists the approval bonus, which the old direct read never returned', async () => {
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);

    await waitFor(() => expect(screenText()).toContain('+5,000'));
    expect(screenText()).toContain('Bono');
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_my_wallet_transactions'))).toBe(true);
  });
});

// TG-100 round 2 (R3): the dollar line, measured on what renders: its painted colour over the card, which is
// one solid surface since #1520.
describe.each(['light', 'dark'] as const)('driver Credit tab: the dollar line on the card, %s theme', (mode) => {
  afterEach(() => { theme.scheme = 'light'; });

  it('reads at 4.5:1 or more', async () => {
    theme.scheme = mode;
    wallet({ anchorUsdCents: '148.0000', unbackedCup: 3925 });
    await renderScreen(WalletScreen);
    const line = await waitFor(() => getByText('≈ 5.48 USD · 1.48 USD con valor protegido'));
    const card = getByText(tr('wallet.balance_label', { ns: 'driver' })).parentElement!.parentElement!;
    expect(card.contains(line)).toBe(true);
    const fill = parseColor(getComputedStyle(card).backgroundColor)!;
    expect(hex(fill)).toBe((mode === 'dark' ? cubanDark : cubanLight).bg.elev1);
    const color = parseColor(getComputedStyle(line).color)!;
    expect(contrast(over(color, fill), fill)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('TG-122 driver credit movements', () => {
  const legacy = (id: string, amounts: number[]) => ({
    id, type: 'adjustment', status: 'posted', created_at: '2026-12-06T18:00:00Z',
    ledger_entries: amounts.map(amount => ({ amount, account_id: ACCOUNT })),
  });
  beforeEach(() => {
    output.write.mockClear();
    output.share.mockClear();
    wallet({ anchorUsdCents: null, unbackedCup: 0 });
  });
  it('omits zero nets from visible rows and accessible labels on the older reader', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () =>
      json([legacy('split', [80, -80]), legacy('zero', [0]), legacy('mixed', [400, -150])]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('+250 CUP'));
    expect(document.querySelectorAll('[aria-label="Ajuste: 0 CUP"]')).toHaveLength(0);
    expect(screenText().match(/Ajuste/g)).toHaveLength(1);
  });

  it('uses the signed net of the selected account on the new reader', async () => {
    const row = { account_id: ACCOUNT, txn_type: 'adjustment', kind: 'adjustment', txn_status: 'posted',
      created_at: '2026-12-06T18:00:00Z', net_amount: -150, leg_amounts: [-150] };
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([
      { ...row, transaction_id: 'own' }, { ...row, account_id: 'other', transaction_id: 'elsewhere' },
    ]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('−150 CUP'));
    expect(screenText().match(/−150 CUP/g)).toHaveLength(1);
    expect(backend.requests.some(req => req.path.includes('get_my_wallet_transactions'))).toBe(false);
  });

  it('counts 1000 valid nets in the export even when two rows near the limit net to zero', async () => {
    const rows = Array.from({ length: 1002 }, (_, i) => legacy('tx-' + i, i === 997 || i === 998 ? [80, -80] : [i + 1]));
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', req => {
      const { p_limit, p_offset, p_account_id } = req.body as { p_limit: number; p_offset: number; p_account_id: string };
      expect(p_account_id).toBe(ACCOUNT);
      return json(rows.slice(p_offset, p_offset + p_limit));
    });
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('+1 CUP'));
    await press(getButton('Exportar CSV'));
    await waitFor(() => expect(output.share).toHaveBeenCalledTimes(1));
    const csv = String(output.write.mock.calls[0]?.[1]).split('\n');
    expect(csv).toHaveLength(1001);
    expect(csv.at(-1)).toContain(',1002,');
    expect(csv.some(row => row.endsWith(',0,'))).toBe(false);
  });

  it.each([
    ['en', 'Export CSV', 'Date,Type,Description,Amount', 'Adjustment'],
    ['pt', 'Exportar CSV', 'Data,Tipo,Descrição,Valor', 'Ajuste'],
  ])('uses %s and follows the timestamp and id across short pages', async (language, label, headers, kind) => {
    await i18n.changeLanguage(language);
    const row = { account_id: ACCOUNT, txn_type: 'adjustment', kind: 'adjustment', txn_status: 'posted',
      created_at: '2026-12-06T18:00:00Z', net_amount: -150, leg_amounts: [-150] };
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', req => {
      const params = req.body as Record<string, unknown>;
      expect(params).toMatchObject({ p_account_id: ACCOUNT, p_filter: 'all' });
      if (params.p_before_id) {
        expect(params).toMatchObject({ p_before_id: 'b', p_before_at: row.created_at });
        return json([{ ...row, transaction_id: 'a', net_amount: 33, leg_amounts: [33] }]);
      }
      return json([{ ...row, transaction_id: 'b', has_more: true }]);
    });
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('+33 CUP'));
    await press(getButton(label));
    await waitFor(() => expect(output.share).toHaveBeenCalledTimes(1));
    const csv = String(output.write.mock.calls[0]?.[1]).split('\n');
    expect(csv).toHaveLength(3);
    expect(csv[0]).toContain(headers);
    expect(csv[1]).toContain(',' + kind + ',,-150,');
    expect(csv[2]).toContain(',' + kind + ',,33,');
    await i18n.changeLanguage('es');
  });

  it('retries a failed read in place without switching to legacy on a service error', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json({ code: 'UNAVAILABLE' }, { status: 503 }));
    await renderScreen(WalletScreen);
    const retry = 'No se pudo cargar el historial. Reintentar';
    await waitFor(() => expect(screenText()).toContain(retry));
    expect(screenText()).not.toContain('Sin transacciones');
    expect(sideMargin(getByText(retry))).toBe(SCREEN_GUTTER);
    expect(backend.requests.some(req => req.path.includes('get_my_wallet_transactions'))).toBe(false);
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([]));
    await press(getButton(retry));
    await waitFor(() => expect(screenText()).toContain('Sin transacciones'));
    expect(screenText()).not.toContain(retry);
  });

  it('ignores repeated taps and discards a late export after leaving the screen', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([legacy('first', [23])]));
    const view = await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('+23 CUP'));
    let finish!: (response: Response) => void;
    const waiting = new Promise<Response>(resolve => { finish = resolve; });
    const read = vi.fn(() => waiting);
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', read);
    await press(getButton('Exportar CSV'));
    await press(getButton('Exportar CSV'));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await view.unmount();
    await act(async () => finish(json([{
      account_id: ACCOUNT, transaction_id: 'old', txn_type: 'adjustment', kind: 'adjustment',
      txn_status: 'posted', created_at: '2026-12-06T18:00:00Z', net_amount: 23, leg_amounts: [23],
    }])));
    expect(output.write).not.toHaveBeenCalled();
    expect(output.share).not.toHaveBeenCalled();
  });
});
