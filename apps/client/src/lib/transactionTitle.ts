/**
 * Text of a wallet history row (QA R8-01).
 *
 * The server writes some descriptions itself, in Spanish ("Pago de viaje
 * #8de0d270", "Comision viaje efectivo #…", "Ajuste por tipo de cambio (ancla
 * USD)", "Regalo", "Recarga"). Those rows show the translated label instead,
 * plus the reference when the description has one. Admin notes on an
 * adjustment ("Fundador") and bonus codes ("Bono de bienvenida - código
 * SANTI45") are written by people and stay as written.
 *
 * The rule reads the raw ledger row, not the presentation kind:
 * classifyWalletTxn calls a positive adjustment a refund, and deciding by kind
 * would replace an admin's note with "Refund" (cross-plan R1-03).
 */

const SERVER_WRITTEN_TYPES = new Set([
  'ride_payment',
  'ride_hold',
  'ride_hold_release',
  'redemption',
  'commission',
  'fx_revaluation',
  'recharge',
  'refund',
  'transfer_in',
  'transfer_out',
  'insurance_premium',
]);

const SERVER_WRITTEN_REFERENCES = new Set(['tip', 'cancellation_penalty', 'wallet_transfer']);

export interface TitledTransaction {
  type?: string | null;
  reference_type?: string | null;
  description?: string | null;
}

export function transactionTitle(tx: TitledTransaction, label: string): string {
  const text = tx.description?.trim();
  if (!text) return label;
  const serverWritten =
    SERVER_WRITTEN_TYPES.has(tx.type ?? '') || SERVER_WRITTEN_REFERENCES.has(tx.reference_type ?? '');
  if (!serverWritten) return text;
  const ref = text.match(/#[0-9a-f]{8}\b/i)?.[0];
  return ref ? `${label} ${ref}` : label;
}

/** Human-readable i18n label from a classified transaction view (kind + direction). */
export function getTransactionLabel(
  view: { kind: string; isCredit: boolean },
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  switch (view.kind) {
    case 'recharge':
      return t('wallet.txn_recharge', { defaultValue: 'Recarga de saldo' });
    case 'ride':
      return view.isCredit
        ? t('wallet.txn_ride_earning', { defaultValue: 'Ingreso por viaje' })
        : t('wallet.txn_ride_payment', { defaultValue: 'Pago de viaje' });
    case 'commission':
      return t('wallet.txn_commission', { defaultValue: 'Comisión' });
    case 'gift':
    case 'transfer':
      return view.isCredit
        ? t('wallet.txn_gift_received', { defaultValue: 'Regalo recibido' })
        : t('wallet.txn_gift_sent', { defaultValue: 'Regalo enviado' });
    case 'tip':
      return view.isCredit
        ? t('wallet.txn_tip_received', { defaultValue: 'Propina recibida' })
        : t('wallet.txn_tip_sent', { defaultValue: 'Propina enviada' });
    case 'penalty':
      return t('wallet.txn_penalty', { defaultValue: 'Penalización por cancelación' });
    case 'bonus':
      return t('wallet.txn_bonus', { defaultValue: 'Bonificación' });
    case 'refund':
      return t('wallet.txn_refund', { defaultValue: 'Reembolso' });
    case 'insurance':
      return t('wallet.txn_insurance', { defaultValue: 'Seguro de viaje' });
    case 'fx':
      return t('wallet.txn_fx', { defaultValue: 'Ajuste por tipo de cambio' });
    case 'adjustment':
    default:
      return t('wallet.txn_adjustment', { defaultValue: 'Ajuste' });
  }
}
