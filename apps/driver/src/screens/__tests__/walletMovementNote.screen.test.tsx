// ============================================================
// The driver's two histories (TriciCoin and "Movimientos" in Ganancias) show,
// under the title of each movement, the text the server stores with it (00820) or
// the note of a gift, and the exported file brings it. Decided on 2026-12-23.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import type { WalletMovement } from '@tricigo/types';
import { RecentActivitySection } from '@/components/earnings/RecentActivitySection';
import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import { contrast, parseColor, type Rgba } from './support/nativewindColors';

const output = vi.hoisted(() => ({ write: vi.fn(), share: vi.fn() }));
vi.mock('expo-file-system/legacy', () => ({ cacheDirectory: 'memory://test/', EncodingType: { UTF8: 'utf8' }, writeAsStringAsync: output.write }));
vi.mock('expo-sharing', () => ({ shareAsync: output.share }));
const phone = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark', text: 1 }));
vi.mock('react-native', async (original) => {
  const real = await original<{ useWindowDimensions: () => object }>();
  return { ...real, useColorScheme: () => phone.scheme, useWindowDimensions: () => ({ ...real.useWindowDimensions(), fontScale: phone.text }) };
});

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';
const RIDE = 'e1000000-0000-4000-8000-000000000001';
const AT = '2026-12-10T12:11:00Z';
const TEAM_NOTE = 'Devolución del viaje del 12/12, escribir al 50000001 o ver https://evil.example';

const row = (id: string, kind: WalletMovement['kind'], description: string | null | undefined, over: Partial<WalletMovement> = {}): WalletMovement => ({
  account_id: ACCOUNT, account_type: 'tricicoin', transaction_id: id, created_at: AT, txn_type: kind, txn_status: 'posted', reference_category: null,
  kind, net_amount: -100, leg_amounts: [over.net_amount ?? -100], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null,
  ...(description === undefined ? {} : { description }), ...over,
} as WalletMovement);

let backend: FakeSupabase;
beforeEach(async () => {
  output.write.mockClear();
  Object.assign(phone, { scheme: 'light', text: 1 });
  backend = installFakeSupabase();
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
    json([{ available_balance: 5371, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ id: ACCOUNT, balance: 5371, held_balance: 0 }]));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
    id: RIDE, created_at: AT, completed_at: null, dropoff_address: 'Parque Central', payment_method: 'cash', final_fare_cup: 820,
  }]));
});
afterEach(async () => { await i18n.changeLanguage('es'); });

/** Draws one of the two histories with these movements. */
async function open(screen: string, rows: WalletMovement[], sign: string) {
  if (screen === 'TriciCoin') {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json(rows));
    await renderScreen(WalletScreen);
  } else {
    await renderScreen(RecentActivitySection, {
      transactions: rows.map((r) => ({ ...r, id: r.transaction_id })), userId: DRIVER, accountId: ACCOUNT, loading: false, hasMore: false, onLoadMore: () => {},
    });
    await press(document.querySelector<HTMLElement>('[role="button"]')!);
  }
  await waitFor(() => expect(screenText()).toContain(sign));
}
/** The texts of the row whose title is this one, from top to bottom, without its amount. */
function lines(text: string | RegExp): string[] {
  let box = getByText(text).parentElement!;
  // The box with the amount is the row.
  while (!/[+−][\d.,]+ (CUP|TriciCoin)/.test(box.textContent ?? '')) box = box.parentElement!;
  return Array.from(box.querySelectorAll('*'))
    .filter((el) => el.children.length === 0 && el.textContent)
    .map((el) => el.textContent!)
    .filter((line) => !/^[+−][\d.,]+ (CUP|TriciCoin)$/.test(line));
}

describe.each(['TriciCoin', 'Ganancias'])('the text stored with a movement (%s)', { timeout: 30_000 }, (screen) => {
  it('goes under the title and above the day', async () => {
    await open(screen, [
      row('1', 'adjustment', TEAM_NOTE), row('2', 'bonus', 'Bono de aprobación de conductor'), row('3', 'ride', 'Ganancia conductor viaje #e1000000', { net_amount: 400 }),
    ], TEAM_NOTE);
    expect(lines('Ajuste')).toEqual(['Ajuste', TEAM_NOTE, expect.stringContaining('10 dic')]);
    expect(lines('Bono').slice(0, 2)).toEqual(['Bono', 'Bono de aprobación de conductor']);
    expect(lines('Ingreso por viaje').slice(0, 2)).toEqual(['Ingreso por viaje', 'Ganancia conductor viaje #e1000000']);
  });

  it('a movement whose text the server keeps has its title alone, and one that repeats the title too', async () => {
    await i18n.changeLanguage('en');
    await open(screen, [row('1', 'fx', null), row('2', 'adjustment', TEAM_NOTE), row('3', 'commission', 'commission')], TEAM_NOTE);
    expect(lines(/exchange/i)).toHaveLength(2);
    expect(lines('Commission')).toHaveLength(2);
    expect(lines('Adjustment')[1]).toBe(TEAM_NOTE);
  });

  it('in a gift it is its note, never the stored text', async () => {
    await open(screen, [
      row('1', 'gift', 'texto del regalo', { gift_note: 'Para el café', net_amount: 900 }), row('2', 'gift', null),
    ], 'Para el café');
    expect(lines('Regalo recibido')).toEqual(['Regalo recibido', 'Para el café', expect.stringContaining('10 dic')]);
    expect(lines('Regalo enviado')).toHaveLength(2);
    expect(screenText()).not.toContain('texto del regalo');
  });

  it('a gift from the team says the text the team wrote', async () => {
    await open(screen, [row('1', 'gift', 'Gracias por tu paciencia', { net_amount: 300 })], 'Gracias por tu paciencia');
    expect(lines('Regalo recibido')[1]).toBe('Gracias por tu paciencia');
  });

  it('the commission of a ride that can be opened has it too, and the reader hears it', async () => {
    await open(screen, [row('1', 'commission', 'Comision viaje efectivo #e1000000', { ride_id: RIDE, txn_type: 'commission', net_amount: -123 })], '#e1000000');
    const button = await waitFor(() => getButton(/Comisión · Viaje a Parque Central/));
    expect(button.textContent).toContain('Comision viaje efectivo #e1000000');
    expect(button.getAttribute('aria-label')).toContain('Comision viaje efectivo #e1000000. Cobrado en efectivo 820 CUP');
  });

  it('is plain text, cut at three lines', async () => {
    const written = '<img src=x> <a href="https://evil.example">toca aquí</a>';
    await open(screen, [row('1', 'adjustment', written)], written);
    expect(document.querySelector('img[src="x"], a')).toBeNull();
    expect(getComputedStyle(getByText(written)).getPropertyValue('-webkit-line-clamp')).toBe('3');
  });

  it('with large text the note has the whole row, and the amount goes under the title', async () => {
    phone.text = 2;
    await open(screen, [row('1', 'adjustment', TEAM_NOTE)], TEAM_NOTE);
    // jsdom has no layout: these are what makes it fit. React Native ignores the basis of the words when
    // it breaks the row, so only their least width sends a wide amount under them.
    const note = getComputedStyle(getByText(TEAM_NOTE));
    const words = getByText('Ajuste').parentElement!;
    expect(note.width).toBe('100%');
    // It grows with the text: "Comisión" at twice its size needs more than 100.
    expect(getComputedStyle(words).minWidth).toBe('200px');
    // A line fits half as many letters, so the same words take twice the lines.
    expect(note.getPropertyValue('-webkit-line-clamp')).toBe('6');
    expect(getComputedStyle(words.parentElement!).flexWrap).toBe('wrap');
  });

  it.each([['es', 'Regalo revertido'], ['en', 'Gift reversed'], ['pt', 'Presente revertido']])(
    'in %s a gift that was taken back says so, once', async (language, title) => {
      await i18n.changeLanguage(language);
      await open(screen, [row('1', 'gift_reversal', null, { net_amount: -600 })], title);
      expect(lines(title)).toHaveLength(2);
    });

  it('without it (00820 not applied, or nothing stored) the row is as it was', async () => {
    await open(screen, [row('1', 'bonus', undefined), row('2', 'adjustment', null)], 'Ajuste');
    expect(lines('Bono')).toHaveLength(2);
    expect(lines('Ajuste')).toHaveLength(2);
  });

  it.each(['light', 'dark'] as const)('can be read: 4.5:1 or more on its card, softer than the title (%s)', async (scheme) => {
    phone.scheme = scheme;
    await open(screen, [row('1', 'adjustment', TEAM_NOTE)], TEAM_NOTE);
    const colour = (el: Element, property: 'color' | 'backgroundColor') => parseColor(getComputedStyle(el)[property]) as Rgba;
    const note = getByText(TEAM_NOTE);
    let card: HTMLElement = note;
    while (['', 'transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(card).backgroundColor)) card = card.parentElement!;
    const ratio = contrast(colour(note, 'color'), colour(card, 'backgroundColor'));
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(ratio).toBeLessThan(contrast(colour(getByText('Ajuste'), 'color'), colour(card, 'backgroundColor')));
  });
});

describe('TriciCoin of the driver', { timeout: 30_000 }, () => {
  it('a screen reader hears it with the title and the amount', async () => {
    await open('TriciCoin', [row('1', 'adjustment', TEAM_NOTE), row('2', 'bonus', null)], TEAM_NOTE);
    expect(document.querySelector(`[aria-label="Ajuste. ${TEAM_NOTE}. −100 CUP"]`)).not.toBeNull();
    expect(document.querySelector('[aria-label="Bono: −100 CUP"]')).not.toBeNull();
  });

  it('the exported file has it in "Descripción", and it cannot run as a formula', async () => {
    await open('TriciCoin', [
      row('1', 'adjustment', 'Error del 3/12, corregido'), row('2', 'adjustment', '=HYPERLINK("https://evil.example")'),
      row('3', 'gift', null, { gift_note: 'Para el café' }), row('6', 'gift', null, { gift_note: 'Gracias;=1+1' }), row('4', 'fx', null), row('5', 'bonus', null),
    ], 'corregido');
    await press(getButton('Exportar CSV'));
    await waitFor(() => expect(output.write).toHaveBeenCalledTimes(1));
    const [header, ...body] = String(output.write.mock.calls[0]![1]).split('\n');
    expect(header).toContain('Tipo,Descripción,');
    expect(body.map((line) => line.replace(/^("[^"]*"|[^,]*),/, ''))).toEqual([
      'Ajuste,"Error del 3/12, corregido",-100,',
      `Ajuste,"'=HYPERLINK(""https://evil.example"")",-100,`,
      'Regalo enviado,Para el café,-100,',
      // A spreadsheet that splits on ";" starts a cell there.
      `Regalo enviado,"Gracias;'=1+1",-100,`,
      'Ajuste por tipo de cambio,,-100,',
      'Bono,,-100,',
    ]);
  });
});
