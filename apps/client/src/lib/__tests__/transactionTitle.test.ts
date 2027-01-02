import { beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import type { WalletMovementKind } from '@tricigo/types';
import { bootI18n } from '../i18nStartup';
import { movementIconView } from '../walletHistory';
import { movementTitle } from '../transactionTitle';
import { walletTxnIcon } from '@tricigo/utils';

// The title of a history row is its kind and its direction, in the language of the app. Before 00778 it was
// the server's Spanish description when there was one, in every language (R8-01).

const title = (lng: string, kind: WalletMovementKind, net_amount: number) =>
  movementTitle({ kind, net_amount }, i18n.getFixedT(lng, 'common') as (key: string, opts?: Record<string, unknown>) => string);

beforeAll(() => {
  bootI18n();
});

describe('movementTitle', () => {
  it.each<[WalletMovementKind, string, string]>([
    ['ride', 'Ingreso por viaje', 'Pago de viaje'],
    ['gift', 'Regalo recibido', 'Regalo enviado'],
    ['transfer', 'Transferencia recibida', 'Transferencia enviada'],
    ['tip', 'Propina recibida', 'Propina enviada'],
  ])('%s says which way it went', (kind, received, sent) => {
    expect([title('es', kind, 100), title('es', kind, -100)]).toEqual([received, sent]);
  });

  it('has its own words for every kind, in the three languages', () => {
    const kinds: WalletMovementKind[] = ['recharge', 'recharge_recovery', 'ride', 'commission', 'gift', 'gift_reversal', 'tip', 'penalty', 'bonus', 'refund', 'adjustment', 'fx', 'transfer', 'insurance', 'other'];
    for (const lng of ['es', 'en', 'pt']) {
      const titles = kinds.map((kind) => title(lng, kind, -100));
      expect(new Set(titles).size, lng).toBe(kinds.length);
      for (const text of titles) expect(text).not.toMatch(/wallet\.|txn_/);
    }
    expect(title('en', 'fx', 120)).toBe('Exchange-rate adjustment');
    expect(title('pt', 'ride', -2974)).toBe('Pagamento de viagem');
  });

  it('a kind of a newer server is a movement, not an adjustment', () => {
    expect(title('es', 'something_new' as WalletMovementKind, 5)).toBe('Movimiento');
  });
});

describe('movementIconView', () => {
  it('gives an icon to the kinds that walletTxnIcon does not know', () => {
    expect(walletTxnIcon(movementIconView({ kind: 'gift_reversal', net_amount: -5 }))).toBe('refresh');
    expect(walletTxnIcon(movementIconView({ kind: 'other', net_amount: 5 }))).toBe('swap-horizontal');
    expect(walletTxnIcon(movementIconView({ kind: 'gift', net_amount: 5 }))).toBe('arrow-down');
    expect(walletTxnIcon(movementIconView({ kind: 'gift', net_amount: -5 }))).toBe('arrow-up');
  });
});
