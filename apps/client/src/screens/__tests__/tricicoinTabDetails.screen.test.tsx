// The TriciCoin tab seen in the emulator at 360 x 800 (P29 to P32): the bar of "Recargar" and "Regalar"
// was 4 points short, the shadows of the cards ended in a straight line on both sides, the small greys
// were at 4.29:1 in dark, and with large text the tab bar read "Mis via…" and "TriciCo…".
import { act, createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { cubanDark, cubanLight, SCREEN_GUTTER } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode } from '@/stores/theme.store';
import TabLayout from '../../../app/(tabs)/_layout';
import WalletScreen from '../../../app/(tabs)/wallet';
import { contrast } from './colour';

const seen = vi.hoisted(() => ({
  tabs: undefined as undefined | ((of: { route: { name: string } }) => Record<string, unknown>),
  screen: {} as { padded?: boolean },
  list: {} as { contentContainerStyle?: { paddingHorizontal?: number; paddingTop?: number } },
}));
vi.mock('expo-router', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Tabs: Object.assign(({ screenOptions }: { screenOptions: typeof seen.tabs }) => { seen.tabs = screenOptions; return null; }, { Screen: () => null }),
}));
vi.mock('@tricigo/ui/Screen', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Screen: ({ padded, children }: { padded?: boolean; children?: ReactNode }) => { seen.screen = { padded }; return createElement('div', null, children); },
}));
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<{ FlatList: React.ComponentType<Record<string, unknown>> }>();
  return { ...actual, FlatList: (props: Record<string, unknown>) => { seen.list = props as typeof seen.list; return createElement(actual.FlatList, props); } };
});
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', phone: '+5350000001', is_active: true };
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const PAID = '66666666-6666-4666-8666-666666666666';
const movement = (over: Record<string, unknown>) => ({
  account_id: ACCOUNT_ID, account_type: 'customer_cash', transaction_id: 't', created_at: new Date().toISOString(), txn_type: 'recharge',
  txn_status: 'posted', reference_category: 'recharge', kind: 'recharge', net_amount: 19600, leg_amounts: [19600], ride_id: null,
  payment_intent_id: null, gift_note: null, gift_reversed: null, has_more: false, ...over,
});

let backend: FakeSupabase;
beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT_ID));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
    id: ACCOUNT_ID, user_id: RIDER.id, account_type: 'customer_cash', balance: 19614, held_balance: 0,
    balance_usd_cents: 2001, migration_rate: 980, migration_bonus_pct: 0, anchor_usd_cents: 2001,
  }]));
  // The dollars of a row are the ones of today's rate (TG-102), not of the rate stamped in the wallet.
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([
    movement({ payment_intent_id: PAID }), movement({ transaction_id: 'fx', kind: 'fx', txn_type: 'fx_revaluation', net_amount: 14, leg_amounts: [14] }),
  ]));
  backend.onPath('/rest/v1/rpc/get_my_month_ride_value', () => json([{ month_start: '2026-12-01T04:00:00Z', ride_count: 3, total_fare_cup: 9000 }]));
  backend.onPath('/rest/v1/wallet_receipts', (req) => restRowsResponse(req, [{ id: 'r', payment_intent_id: PAID, receipt_no: 'REC-1', pdf_storage_path: 'r/1.pdf' }]));
  useAuthStore.getState().setUser(RIDER as never);
});

const color = (el: Element) => getComputedStyle(el).color;
const wallet = async () => {
  await renderScreen(WalletScreen);
  await waitFor(() => getByText('Este mes'));
  await waitFor(() => getByText('Valor en USD sin cambios'));
  await waitFor(() => getByText(/^≈ \+/));
};

describe('the TriciCoin tab at 360 points', { timeout: 30_000 }, () => {
  it('"Recargar" and "Regalar" share the whole bar, whatever its width (P29)', async () => {
    await wallet();
    // The same share for the two, and both grow to fill it.
    const [recharge, gift] = [getButton('Recargar'), getButton('Regalar')].map(({ style }) => [style.flexGrow, style.flexBasis, style.width]);
    expect(recharge).toEqual(['1', expect.stringMatching(/^\d+px$/), '']);
    expect(gift).toEqual(recharge);
  });

  it('the margin is inside the list, so nothing cuts the shadow of a card (P30)', async () => {
    await wallet();
    expect(seen.screen.padded).toBe(false);
    expect(seen.list.contentContainerStyle?.paddingHorizontal).toBe(SCREEN_GUTTER);
    // And the space under the title: a straight line cut the shadow above the balance card (TG-514).
    expect(seen.list.contentContainerStyle?.paddingTop).toBe(16);
    expect(getByText('TriciCoin').parentElement!.parentElement!.className).not.toMatch(/\bmb-/);
  });

  it.each([['light', cubanLight], ['dark', cubanDark]] as const)('its small texts have 4.5:1 or more on their card, in %s (P31)', async (scheme, { bg }) => {
    setThemeMode(scheme);
    try {
      await wallet();
      for (const text of ['Este mes', 'Viajes', 'Valor en USD sin cambios', /^≈ \+/]) {
        const el = Array.from(document.querySelectorAll('div, span')).find((e) => !e.children.length && (typeof text === 'string' ? e.textContent === text : text.test(e.textContent ?? '')) && !e.closest('[role="radio"]'));
        expect(contrast(color(el!), bg.elev1), String(text)).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await act(async () => setThemeMode('light'));
    }
  });

  it('what is written over the orange and the amber is dark (TG-399)', async () => {
    await wallet();
    const label = (el: HTMLElement, text: string | RegExp) => Array.from(el.querySelectorAll('*')).find((e) => !e.children.length && (typeof text === 'string' ? e.textContent === text : text.test(e.textContent ?? '')))!;
    expect(contrast(color(label(getButton('Recargar'), 'Recargar')), '#FF4D00')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(getByText('Todos')), '#FF4D00')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(getByText(/REC-1/)), '#FFB547')).toBeGreaterThanOrEqual(4.5);
    expect(parseFloat(getByText(/REC-1/).closest<HTMLElement>('[role="button"]')!.style.minHeight)).toBeGreaterThanOrEqual(44);
    await press(getButton('Recargar'));
    await press(await waitFor(() => getByText('$50')));
    expect(contrast(color(getByText('$50')), '#FF4D00')).toBeGreaterThanOrEqual(4.5);
  });

  it('the names of the tabs do not grow out of their place (P32)', async () => {
    await renderScreen(TabLayout);
    expect(seen.tabs!({ route: { name: 'wallet' } }).tabBarAllowFontScaling).toBe(false);
  });
});
