// ============================================================
// /wallet shows, under the title of each movement, the text the server stores with
// it (00820), or the note of a gift. Decided on 2026-12-23. The page, the service
// and the shared rule against a fake backend.
// ============================================================

import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exchangeRateService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import WalletPage from '@/app/wallet/page';
import { metadata } from '@/app/wallet/layout';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/wallet' }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const RIDER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const RIDE = '44444444-4444-4444-8444-444444444444';
const TEAM_NOTE = 'Devolución del viaje del 12/12, escribir al 52811234 o ver https://evil.example';
const REFERENCE = 'Pago de viaje #44444444';

/** A row of get_my_wallet_movements (00778 and 00820). */
const row = (id: string, kind: string, description: string | null | undefined, over: Record<string, unknown> = {}) => ({
  account_id: ACCOUNT, account_type: 'customer_cash', transaction_id: id, created_at: '2026-12-10T12:00:00Z', txn_type: kind, txn_status: 'posted',
  reference_category: null, kind, net_amount: -100, leg_amounts: [-100], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null,
  has_more: false, ...(description === undefined ? {} : { description }), ...over,
});

let backend: FakeSupabase;
beforeEach(async () => {
  vi.spyOn(exchangeRateService, 'getConfirmedUsdCupRate').mockResolvedValue(null);
  backend = installFakeSupabase();
  await backend.signIn({ id: RIDER });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance: 2500, held_balance: 0 }]));
});
afterEach(async () => {
  window.history.replaceState({}, '', '/wallet');
  vi.restoreAllMocks();
  await i18n.changeLanguage('es');
});

async function open(rows: unknown[], sign: string) {
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json(rows));
  await renderScreen(WalletPage);
  await waitFor(() => expect(document.querySelector('.wallet-tx-list')?.textContent).toContain(sign));
}
/** The texts of the row whose title is this one, from top to bottom, without its amount. */
function lines(text: string): string[] {
  const row = Array.from(document.querySelectorAll('.wallet-tx-item')).find((item) => item.querySelector('p')?.textContent === text);
  if (!row) throw new Error(`no row says ${text}: ${screenText()}`);
  return Array.from(row.querySelectorAll('p')).map((line) => line.textContent!);
}

describe('/wallet: the text stored with a movement', { timeout: 30_000 }, () => {
  it('goes under the title and above the day: a ride, an adjustment and a bonus', async () => {
    await open([row('1', 'ride', REFERENCE), row('2', 'adjustment', TEAM_NOTE), row('3', 'bonus', 'Bono de referido - codigo ROSA12')], TEAM_NOTE);
    expect(lines('Pago de viaje').slice(0, 2)).toEqual(['Pago de viaje', REFERENCE]);
    expect(lines('Ajuste').slice(0, 2)).toEqual(['Ajuste', TEAM_NOTE]);
    expect(lines('Crédito promocional').slice(0, 2)).toEqual(['Crédito promocional', 'Bono de referido - codigo ROSA12']);
    expect(lines('Ajuste')).toHaveLength(3);
  });

  it.each([['es', 'Ajuste por tipo de cambio'], ['en', 'Exchange rate adjustment'], ['pt', 'Ajuste por taxa de câmbio']])(
    'in %s it is not repeated when it says what the title says', async (language, title) => {
      await i18n.changeLanguage(language);
      await open([row('1', 'fx', 'Ajuste por tipo de cambio (ancla USD)')], title);
      expect(lines(title)).toHaveLength(2);
      expect(screenText()).not.toContain('ancla');
    });

  it('in a gift it is its note, never the stored text', async () => {
    const gift = { net_amount: 600, leg_amounts: [600], reference_category: 'wallet_transfer', gift_reversed: false };
    await open([row('1', 'gift', 'texto del regalo', { ...gift, gift_note: 'Para el café' })], 'Para el café');
    expect(lines('Regalo recibido')[1]).toBe('Para el café');
    expect(screenText()).not.toContain('texto del regalo');
  });

  it('a gift from the team says its text in the history and when it is opened from its notice', async () => {
    window.history.replaceState({}, '', '/wallet?gift=55555555-5555-4555-8555-555555555555');
    await open([row('1', 'gift', 'Gracias por tu paciencia', { net_amount: 300, leg_amounts: [300], reference_category: 'admin_action' })], 'Gracias por tu paciencia');
    expect(lines('Regalo recibido')[1]).toBe('Gracias por tu paciencia');
    await waitFor(() => expect(lines('Te regalaron TriciCoin')[1]).toBe('Gracias por tu paciencia'));
  });

  it('a ride that can be opened says its reference and how much of the fare it was', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ id: RIDE, payment_method: 'mixed', final_fare_cup: 4568 }]));
    await open([row('1', 'ride', REFERENCE, { txn_type: 'ride_payment', ride_id: RIDE })], '4,568 CUP');
    expect(lines('Pago de viaje').slice(1, 3)).toEqual([REFERENCE, 'Tu parte (TriciCoin) de un viaje de 4,568 CUP']);
    expect(getByText(REFERENCE).closest('a')?.getAttribute('href')).toBe(`/rides/${RIDE}`);
  });

  it('is plain text: no tag, no link, and cut at three lines', async () => {
    const written = '<img src=x onerror="alert(1)"> <a href="https://evil.example">toca aquí</a>';
    await open([row('1', 'adjustment', written)], written);
    const list = document.querySelector('.wallet-tx-list')!;
    expect(list.querySelector('img, a, script')).toBeNull();
    const style = getComputedStyle(getByText(written));
    expect(style.getPropertyValue('-webkit-line-clamp')).toBe('3');
    expect(style.overflow).toBe('hidden');
    // Every background of both themes is measured against this colour in textContrast.test.ts.
    expect(getByText(written).style.color).toBe('var(--text-secondary)');
    // Safari on iPhone does not turn its numbers and addresses into links either.
    expect(metadata.formatDetection).toEqual({ telephone: false, date: false, address: false, email: false });
  });

  it('has the whole width of the row, and the note of a gift is not cut', async () => {
    const long = 'Para el café de la mañana. '.repeat(18).trim();
    await open([row('1', 'adjustment', TEAM_NOTE), row('2', 'gift', null, { gift_note: long, net_amount: 60, leg_amounts: [60] })], TEAM_NOTE);
    for (const text of [TEAM_NOTE, long]) expect(getByText(text).parentElement!.style.flex).toBe('1 0 100%');
    expect(getComputedStyle(getByText(long)).getPropertyValue('-webkit-line-clamp')).toBe('');
    expect(getComputedStyle(getByText(long)).overflow).not.toBe('hidden');
  });

  it('without it (00820 not applied, or nothing stored) the row is as it was', async () => {
    await open([row('1', 'bonus', undefined), row('2', 'adjustment', null)], 'Ajuste');
    expect(lines('Crédito promocional')).toHaveLength(2);
    expect(lines('Ajuste')).toHaveLength(2);
  });
});
