import type { WalletMovement } from '@tricigo/types';

/**
 * Title of a wallet history row: its kind, as the server classifies it (00778), and its direction,
 * because a gift is one transaction for both people. Never the text the server stores, which is in
 * Spanish in every language (QA R8-01): that text and the note of a gift go under it (`movementNote`).
 *
 * The keys are in common.json and name it ("common:…"): `t` is the caller's, and its namespace could
 * be another one.
 */
export function movementTitle(
  movement: Pick<WalletMovement, 'kind' | 'net_amount'>,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  const isCredit = movement.net_amount > 0;
  switch (movement.kind) {
    case 'recharge':
      return t('common:wallet.txn_recharge', { defaultValue: 'Recarga de saldo' });
    case 'recharge_recovery':
      return t('common:wallet.txn_recharge_recovery', { defaultValue: 'Descuento por una recarga devuelta' });
    case 'ride':
      return isCredit
        ? t('common:wallet.txn_ride_earning', { defaultValue: 'Ingreso por viaje' })
        : t('common:wallet.txn_ride_payment', { defaultValue: 'Pago de viaje' });
    case 'commission':
      return t('common:wallet.txn_commission', { defaultValue: 'Comisión' });
    case 'gift':
      return isCredit
        ? t('common:wallet.txn_gift_received', { defaultValue: 'Regalo recibido' })
        : t('common:wallet.txn_gift_sent', { defaultValue: 'Regalo enviado' });
    case 'gift_reversal':
      return t('common:wallet.txn_gift_reversal', { defaultValue: 'Regalo revertido' });
    case 'transfer':
      return isCredit
        ? t('common:wallet.txn_transfer_received', { defaultValue: 'Transferencia recibida' })
        : t('common:wallet.txn_transfer_sent', { defaultValue: 'Transferencia enviada' });
    case 'tip':
      return isCredit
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
      return t('common:wallet.txn_adjustment', { defaultValue: 'Ajuste' });
    default:
      return t('common:wallet.txn_other', { defaultValue: 'Movimiento' });
  }
}
