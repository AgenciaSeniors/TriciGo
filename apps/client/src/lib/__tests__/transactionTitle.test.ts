import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { classifyWalletTxn } from '@tricigo/utils';
import { bootI18n } from '../i18nStartup';
import { getTransactionLabel, transactionTitle } from '../transactionTitle';

// R8-01: the wallet history showed the server's Spanish description first
// ("Pago de viaje #8de0d270", "Ajuste por tipo de cambio (ancla USD)") in
// every language. Admin notes and bonus codes stay as written: the classifier
// calls a positive adjustment a refund, so the rule reads the raw row
// (cross-plan R1-03).

const ACCOUNT = 'acc-1';

interface Row {
  type: string;
  reference_type?: string | null;
  description?: string | null;
  amount: number;
}

function title(lng: string, row: Row): string {
  const tx = { ...row, ledger_entries: [{ account_id: ACCOUNT, amount: row.amount }] };
  const t = i18n.getFixedT(lng, 'common') as (key: string, opts?: Record<string, unknown>) => string;
  return transactionTitle(tx, getTransactionLabel(classifyWalletTxn(tx, ACCOUNT), t));
}

beforeAll(() => {
  bootI18n();
});

describe('transactionTitle', () => {
  it('translates a ride payment and keeps its reference', () => {
    const row = { type: 'ride_payment', reference_type: 'ride', description: 'Pago de viaje #8de0d270', amount: -2974 };
    expect(title('en', row)).toBe('Ride payment #8de0d270');
    expect(title('pt', row)).toBe('Pagamento de viagem #8de0d270');
    expect(title('es', row)).toBe('Pago de viaje #8de0d270');
  });

  it('translates the exchange-rate adjustment', () => {
    const row = { type: 'fx_revaluation', reference_type: 'fx', description: 'Ajuste por tipo de cambio (ancla USD)', amount: 120 };
    expect(title('en', row)).toBe('Exchange-rate adjustment');
    expect(title('pt', row)).toBe('Ajuste de câmbio');
  });

  it('keeps an admin note on a positive adjustment, which the classifier calls a refund', () => {
    const row = { type: 'adjustment', reference_type: 'admin_action', description: 'Fundador', amount: 500 };
    expect(classifyWalletTxn({ ...row, ledger_entries: [{ account_id: ACCOUNT, amount: 500 }] }, ACCOUNT).kind).toBe('refund');
    expect(title('en', row)).toBe('Fundador');
    expect(title('pt', row)).toBe('Fundador');
  });

  it('keeps an admin note on a negative adjustment', () => {
    const row = { type: 'adjustment', reference_type: 'admin_action', description: 'Corrección de saldo duplicado', amount: -300 };
    expect(title('en', row)).toBe('Corrección de saldo duplicado');
  });

  it('keeps the code of a bonus', () => {
    const row = { type: 'promo_credit', reference_type: 'promo', description: 'Bono de bienvenida - código SANTI45', amount: 500 };
    expect(title('en', row)).toBe('Bono de bienvenida - código SANTI45');
  });

  it('translates the default text of a gift, and keeps the note its sender wrote', () => {
    const gift = { type: 'transfer_out', reference_type: 'wallet_transfer', amount: 1000 };
    expect(title('en', { ...gift, description: 'Regalo' })).toBe('Gift received');
    // Money review: send_gift stores the sender's note in the description.
    expect(title('en', { ...gift, description: 'Feliz cumple, mamá' })).toBe('Feliz cumple, mamá');
  });

  it('keeps server text that carries detail the label lacks', () => {
    const recharge = { type: 'recharge', reference_type: 'payment_intent', amount: 13600 };
    expect(title('en', { ...recharge, description: 'Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)' })).toBe(
      'Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)',
    );
    expect(title('en', { ...recharge, description: 'Recarga vía NETOPIA' })).toBe('Balance recharge');
    expect(title('en', { type: 'ride_payment', description: 'Pago parcial viaje #8de0d270', amount: -800 })).toBe(
      'Pago parcial viaje #8de0d270',
    );
    expect(title('en', { type: 'refund', description: 'Reembolso de recarga: -13600 CUP', amount: -13600 })).toBe(
      'Reembolso de recarga: -13600 CUP',
    );
  });

  it('translates the cash-ride commission in both of its forms', () => {
    expect(title('en', { type: 'commission', description: 'Comision viaje efectivo #5f7ffc10', amount: -446 })).toBe(
      'Commission #5f7ffc10',
    );
    expect(title('en', { type: 'commission', description: 'Comisión · viaje en efectivo', amount: -446 })).toBe('Commission');
  });

  it('does not translate a template written on another kind of row', () => {
    const row = { type: 'adjustment', reference_type: 'admin_action', description: 'Pago de viaje #8de0d270', amount: 500 };
    expect(title('en', row)).toBe('Pago de viaje #8de0d270');
  });

  it('shows the label when there is no description', () => {
    expect(title('en', { type: 'ride_payment', description: null, amount: -100 })).toBe('Ride payment');
    expect(title('en', { type: 'adjustment', description: '  ', amount: -100 })).toBe('Adjustment');
  });

  it('is what the native wallet renders', () => {
    const wallet = readFileSync(fileURLToPath(new URL('../../../app/(tabs)/wallet.tsx', import.meta.url)), 'utf8');
    const native = wallet.slice(wallet.indexOf('function NativeWalletScreen'));
    expect(native).toContain('transactionTitle(item, getTransactionLabel(view, t))');
    expect(native).not.toContain('item.description ||');
  });
});
