// ============================================================
// The TriciCoin tab shows, under the title of each movement, the text the server
// stores with it (00820): the reference of a ride, the note the team wrote in an
// adjustment, the code of a bonus. A gift keeps its note. Decided on 2026-12-23.
//
// The real tab, service and shared rule against a fake backend, on the phone and
// on the app's web build, which draw their own rows.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getByText, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setOnlineStatus } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode } from '@/stores/theme.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import { contrast } from './colour';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', is_active: true } as const;
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const MOVEMENTS = '/rest/v1/rpc/get_my_wallet_movements';

const TEAM_NOTE = 'Devolución del viaje del 12/12, escribir al 52811234 o ver https://evil.example';
const REFERENCE = 'Pago de viaje #44444444';

/** A row of get_my_wallet_movements (00778 and 00820). */
const row = (id: string, kind: string, description: string | null | undefined, over: Record<string, unknown> = {}) => ({
  account_id: ACCOUNT_ID, account_type: 'customer_cash', transaction_id: id, created_at: new Date().toISOString(), txn_type: kind,
  txn_status: 'posted', reference_category: null, kind, net_amount: -100, leg_amounts: [-100], ride_id: null, payment_intent_id: null,
  gift_note: null, gift_reversed: null, has_more: false, ...(description === undefined ? {} : { description }), ...over,
});

let backend: FakeSupabase;
beforeEach(async () => {
  setOnlineStatus(true);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT_ID));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ id: ACCOUNT_ID, user_id: RIDER.id, account_type: 'customer_cash', balance: 2251, held_balance: 0 }]));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(async () => {
  setThemeMode('light');
  await i18n.changeLanguage('es');
});

async function open(rows: unknown[], sign: string) {
  backend.onPath(MOVEMENTS, () => json(rows));
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toContain(sign));
}
/** The texts of the row whose title is this one, from top to bottom, without its amount. */
function lines(text: string): string[] {
  let box = getByText(text).parentElement!;
  // The box with the amount is the row.
  while (!/[+−][\d.,]+ (CUP|TriciCoin)/.test(box.textContent ?? '')) box = box.parentElement!;
  return Array.from(box.querySelectorAll('*'))
    .filter((el) => el.children.length === 0 && el.textContent)
    .map((el) => el.textContent!)
    .filter((line) => !/^[+−][\d.,]+ (CUP|TriciCoin)$/.test(line));
}

describe.each(['android', 'web'])('the text stored with a movement (%s)', { timeout: 30_000 }, (os) => {
  const initial = Platform.OS;
  beforeEach(() => { (Platform as { OS: string }).OS = os; });
  afterEach(() => { (Platform as { OS: string }).OS = initial; });

  it('goes under the title and above the day: a ride, an adjustment and a bonus', async () => {
    await open([
      row('1', 'ride', REFERENCE), row('2', 'adjustment', TEAM_NOTE), row('3', 'bonus', 'Bono de referido - codigo ROSA12'),
    ], TEAM_NOTE);
    expect(lines('Pago de viaje')).toEqual(['Pago de viaje', REFERENCE, 'Hoy']);
    expect(lines('Ajuste')).toEqual(['Ajuste', TEAM_NOTE, 'Hoy']);
    expect(lines('Bonificación')).toEqual(['Bonificación', 'Bono de referido - codigo ROSA12', 'Hoy']);
  });

  it('is not repeated when it says what the title says, in any language', async () => {
    const rows = [row('1', 'fx', 'Ajuste por tipo de cambio (ancla USD)'), row('2', 'gift_reversal', 'Reversión de regalo'), row('3', 'commission', 'Comisión')];
    await open(rows, 'Ajuste por tipo de cambio');
    for (const title of ['Ajuste por tipo de cambio', 'Regalo revertido', 'Comisión']) expect(lines(title), title).toEqual([title, 'Hoy']);
  });

  it.each([['en', 'Adjustment', 'Exchange-rate adjustment'], ['pt', 'Ajuste', 'Ajuste de câmbio']])(
    'in %s the title is in that language and the text stays as it was written', async (language, adjustment, exchange) => {
      await i18n.changeLanguage(language);
      await open([row('1', 'adjustment', TEAM_NOTE), row('2', 'fx', 'Ajuste por tipo de cambio (ancla USD)')], TEAM_NOTE);
      expect(lines(adjustment).slice(0, 2)).toEqual([adjustment, TEAM_NOTE]);
      expect(lines(exchange)).toHaveLength(2);
      expect(screenText()).not.toContain('ancla');
    });

  it('in a gift the note is the one shown, once, and never the stored text', async () => {
    const gift = { net_amount: 600, leg_amounts: [600], reference_category: 'wallet_transfer', gift_reversed: false };
    await open([
      row('1', 'gift', 'texto del regalo', { ...gift, gift_note: 'Para el café' }), row('2', 'gift', 'texto del regalo', { ...gift, net_amount: -5, leg_amounts: [-5] }),
    ], 'Para el café');
    expect(lines('Regalo recibido')).toEqual(['Regalo recibido', 'Para el café', 'Hoy']);
    expect(lines('Regalo enviado')).toEqual(['Regalo enviado', 'Hoy']);
    expect(screenText()).not.toContain('texto del regalo');
  });

  it('a ride that can be opened says its reference too', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ id: RIDE_ID, payment_method: 'tricicoin', final_fare_cup: 100 }]));
    await open([row('1', 'ride', REFERENCE, { txn_type: 'ride_payment', ride_id: RIDE_ID })], REFERENCE);
    const link = await waitFor(() => {
      const found = getByText(REFERENCE).closest('[role="link"]');
      if (!found) throw new Error('the ride is not read yet');
      return found;
    });
    expect(link.textContent).toContain('100 CUP');
    expect(queryAllByText(REFERENCE)).toHaveLength(1);
  });

  it('is plain text: nothing in it is a tag or a link, and it is cut at three lines', async () => {
    const written = '<img src=x onerror="alert(1)"> <a href="https://evil.example">toca aquí</a>';
    await open([row('1', 'adjustment', written), row('2', 'adjustment', TEAM_NOTE)], written);
    expect(document.querySelector('img[src="x"], a')).toBeNull();
    const note = getByText(TEAM_NOTE);
    expect(note.children).toHaveLength(0);
    expect(note.closest('[role="link"], [role="button"]')).toBeNull();
    expect(getComputedStyle(note).getPropertyValue('-webkit-line-clamp')).toBe('3');
  });

  it('without it (00820 not applied, or nothing stored) the row is as it was', async () => {
    await open([row('1', 'ride', undefined), row('2', 'adjustment', null), row('3', 'bonus', '  ')], 'Ajuste');
    for (const title of ['Pago de viaje', 'Ajuste', 'Bonificación']) expect(lines(title), title).toEqual([title, 'Hoy']);
  });
});

describe('the text stored with a movement can be read', { timeout: 30_000 }, () => {
  it.each(['light', 'dark'] as const)('4.5:1 or more on its card, and softer than the title (%s)', async (mode) => {
    setThemeMode(mode);
    await open([row('1', 'adjustment', TEAM_NOTE)], TEAM_NOTE);
    const note = getByText(TEAM_NOTE);
    let card: HTMLElement = note;
    while (['', 'transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(card).backgroundColor)) card = card.parentElement!;
    const background = getComputedStyle(card).backgroundColor;
    const ratio = contrast(getComputedStyle(note).color, background);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(ratio).toBeLessThan(contrast(getComputedStyle(getByText('Ajuste')).color, background));
  });
});
