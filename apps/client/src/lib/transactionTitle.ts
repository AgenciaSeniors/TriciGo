/**
 * Text of a wallet history row (QA R8-01).
 *
 * The server writes a few fixed descriptions, in Spanish. A row whose
 * description is exactly one of them shows the translated label instead, plus
 * the ride reference when the template has one. Any other description stays
 * as written: an admin's note on an adjustment ("Fundador"), a bonus code
 * ("Bono de bienvenida - código SANTI45"), the note a sender wrote on a gift
 * ("Feliz cumple"), and server text with detail the label lacks ("Recarga vía
 * NETOPIA: 13600 CUP (~$20.00 USD)", "Pago parcial viaje #…").
 *
 * Each template is tied to the ledger types that write it, on the raw row:
 * classifyWalletTxn calls a positive adjustment a refund, and deciding by kind
 * would replace an admin's note with "Refund" (cross-plan R1-03); matching by
 * type alone hid gift notes (money review).
 *
 * The templates were measured in production (180 days of
 * ledger_transactions, 2026-11-23).
 */

const SERVER_TEMPLATES: readonly { types: readonly string[]; pattern: RegExp }[] = [
  { types: ['ride_payment', 'ride_hold', 'ride_hold_release', 'redemption'], pattern: /^Pago de viaje #[0-9a-f]{8}$/i },
  { types: ['commission'], pattern: /^Comisi[oó]n viaje efectivo #[0-9a-f]{8}$/i },
  { types: ['commission'], pattern: /^Comisión · viaje en efectivo$/ },
  { types: ['fx_revaluation'], pattern: /^Ajuste por tipo de cambio \(ancla USD\)$/ },
  { types: ['transfer_in', 'transfer_out'], pattern: /^(Regalo|Regalo recibido|Transferencia enviada|Transferencia recibida)$/ },
  { types: ['recharge'], pattern: /^Recarga vía NETOPIA$/ },
];

export interface TitledTransaction {
  type?: string | null;
  reference_type?: string | null;
  description?: string | null;
}

export function transactionTitle(tx: TitledTransaction, label: string): string {
  const text = tx.description?.trim();
  if (!text) return label;
  const type = tx.type ?? '';
  const template = SERVER_TEMPLATES.some((t) => t.types.includes(type) && t.pattern.test(text));
  if (!template) return text;
  const ref = text.match(/#[0-9a-f]{8}$/i)?.[0];
  return ref ? `${label} ${ref}` : label;
}

/**
 * Human-readable i18n label from a classified transaction view (kind + direction).
 * The keys are in common.json and name it ("common:…"): `t` is the caller's, and
 * its namespace could be another one.
 */
export function getTransactionLabel(
  view: { kind: string; isCredit: boolean },
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  switch (view.kind) {
    case 'recharge':
      return t('common:wallet.txn_recharge', { defaultValue: 'Recarga de saldo' });
    case 'ride':
      return view.isCredit
        ? t('common:wallet.txn_ride_earning', { defaultValue: 'Ingreso por viaje' })
        : t('common:wallet.txn_ride_payment', { defaultValue: 'Pago de viaje' });
    case 'commission':
      return t('common:wallet.txn_commission', { defaultValue: 'Comisión' });
    case 'gift':
    case 'transfer':
      return view.isCredit
        ? t('common:wallet.txn_gift_received', { defaultValue: 'Regalo recibido' })
        : t('common:wallet.txn_gift_sent', { defaultValue: 'Regalo enviado' });
    case 'tip':
      return view.isCredit
        ? t('common:wallet.txn_tip_received', { defaultValue: 'Propina recibida' })
        : t('common:wallet.txn_tip_sent', { defaultValue: 'Propina enviada' });
    case 'penalty':
      return t('common:wallet.txn_penalty', { defaultValue: 'Penalización por cancelación' });
    case 'bonus':
      return t('common:wallet.txn_bonus', { defaultValue: 'Bonificación' });
    case 'refund':
      return t('common:wallet.txn_refund', { defaultValue: 'Reembolso' });
    case 'insurance':
      return t('common:wallet.txn_insurance', { defaultValue: 'Seguro de viaje' });
    case 'fx':
      return t('common:wallet.txn_fx', { defaultValue: 'Ajuste por tipo de cambio' });
    case 'adjustment':
    default:
      return t('common:wallet.txn_adjustment', { defaultValue: 'Ajuste' });
  }
}
