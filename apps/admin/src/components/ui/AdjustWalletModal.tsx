'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { TRICICOIN_NAME } from '@tricigo/utils';
import { isReasonValid } from '@/lib/actionReason';
import { AdminDialog, DialogButton } from './AdminDialog';

// Mirror the wallet_account_type Postgres enum (see
// supabase/migrations/00001_initial_schema.sql + 00094_trc_rebase).
// For drivers the toggle offers 'tricicoin' (the LIVE single-wallet the
// accept_ride commission gate checks — 00300/00340) and 'customer_cash'
// (a driver can also hold rider balance). 'driver_cash' is the frozen
// legacy wallet and is deliberately NOT offered: crediting it is invisible
// to the driver (ADM-01 / BUG-276). The RPC whitelist accepts tricicoin
// since migration 00396.
export type WalletAccountType =
  | 'customer_cash'
  | 'driver_cash'
  | 'driver_hold'
  | 'driver_quota'
  | 'platform_revenue'
  | 'platform_promotions'
  | 'corporate_cash'
  | 'tricicoin';

interface AdjustWalletModalProps {
  open: boolean;
  /** Target user's display name (shown in header) */
  userName: string;
  /** If true, user is a driver — show toggle between customer_cash and tricicoin */
  isDriver?: boolean;
  /** Default account type. Defaults to 'customer_cash' for riders, 'tricicoin' for drivers */
  defaultAccountType?: WalletAccountType;
  loading: boolean;
  onConfirm: (args: {
    accountType: WalletAccountType;
    amountCup: number;
    reason: string;
  }) => void | Promise<void>;
  onCancel: () => void;
}

export function AdjustWalletModal({
  open,
  userName,
  isDriver = false,
  defaultAccountType,
  loading,
  onConfirm,
  onCancel,
}: AdjustWalletModalProps) {
  const { t } = useTranslation('admin');

  const [accountType, setAccountType] = useState<WalletAccountType>(
    defaultAccountType ?? (isDriver ? 'tricicoin' : 'customer_cash'),
  );
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amountStr, setAmountStr] = useState('');
  const [reason, setReason] = useState('');

  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setAccountType(defaultAccountType ?? (isDriver ? 'tricicoin' : 'customer_cash'));
      setDirection('credit');
      setAmountStr('');
      setReason('');
    }
  }, [open, defaultAccountType, isDriver]);

  // Round rather than parseInt: parseInt('15.9') silently truncates to 15.
  // Inputs are step=1 so decimals are rare, but this is money — be exact.
  const amount = Math.round(parseFloat(amountStr));
  const valid =
    !isNaN(amount) &&
    amount > 0 &&
    amount <= 10_000_000 &&
    isReasonValid(reason);

  const signedAmount = direction === 'credit' ? amount : -amount;

  const handleConfirm = () => {
    if (!valid || loading) return;
    void onConfirm({
      accountType,
      amountCup: signedAmount,
      reason: reason.trim(),
    });
  };

  const label = 'font-mono text-2xs uppercase tracking-[0.12em] text-ink-subtle';
  const segment = (selected: boolean, on: string) =>
    `min-h-10 flex-[1_1_7rem] rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${selected ? on : 'text-ink-muted hover:text-ink'}`;
  const field = 'rounded-lg border border-line-strong bg-surface px-3 text-base text-ink placeholder:text-ink-subtle disabled:opacity-60 sm:text-sm';

  return (
    <AdminDialog
      open={open}
      eyebrow={t('admin_ops.adjust_wallet_eyebrow', { defaultValue: 'Operación financiera' })}
      title={t('admin_ops.adjust_wallet_title', { defaultValue: 'Ajustar saldo TriciCoin' })}
      description={t('admin_ops.adjust_wallet_target', {
        defaultValue: `Usuario: ${userName}`,
        userName,
      })}
      onClose={onCancel}
      busy={loading}
      initialFocus={amountRef}
      actions={
        <>
          <DialogButton onClick={onCancel} disabled={loading}>
            {t('admin_ops.cancel', { defaultValue: 'Cancelar' })}
          </DialogButton>
          <DialogButton
            tone={direction === 'credit' ? 'primary' : 'danger'}
            onClick={handleConfirm}
            disabled={!valid || loading}
          >
            {loading
              ? t('admin_ops.applying', { defaultValue: 'Aplicando…' })
              : t('admin_ops.confirm', { defaultValue: 'Confirmar ajuste' })}
          </DialogButton>
        </>
      }
    >
      {isDriver && (
        <div className="mb-4" role="group" aria-label={t('admin_ops.account_type_label', { defaultValue: 'Cuenta' })}>
          <span className={label} aria-hidden="true">
            {t('admin_ops.account_type_label', { defaultValue: 'Cuenta' })}
          </span>
          <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line p-0.5">
            <button
              type="button"
              disabled={loading}
              aria-pressed={accountType === 'customer_cash'}
              onClick={() => setAccountType('customer_cash')}
              className={segment(accountType === 'customer_cash', 'bg-ink text-surface')}
            >
              {t('admin_ops.account_customer', { defaultValue: 'Pasajero' })}
            </button>
            <button
              type="button"
              disabled={loading}
              aria-pressed={accountType === 'tricicoin'}
              onClick={() => setAccountType('tricicoin')}
              className={segment(accountType === 'tricicoin', 'bg-ink text-surface')}
            >
              {t('admin_ops.account_driver', { defaultValue: 'Conductor' })}
            </button>
          </div>
        </div>
      )}

      <div role="group" aria-label={t('admin_ops.direction_label', { defaultValue: 'Operación' })}>
        <span className={label} aria-hidden="true">
          {t('admin_ops.direction_label', { defaultValue: 'Operación' })}
        </span>
        {/* -700 with white: 5.4:1 and 6.4:1. On -500 it was 2.5:1 and 3.8:1. */}
        <div className="mt-1.5 flex flex-wrap gap-1 rounded-lg border border-line p-0.5">
          <button
            type="button"
            disabled={loading}
            aria-pressed={direction === 'credit'}
            onClick={() => setDirection('credit')}
            className={segment(direction === 'credit', 'bg-emerald-700 text-white')}
          >
            {t('admin_ops.direction_credit', { defaultValue: '+ Agregar' })}
          </button>
          <button
            type="button"
            disabled={loading}
            aria-pressed={direction === 'debit'}
            onClick={() => setDirection('debit')}
            className={segment(direction === 'debit', 'bg-red-700 text-white')}
          >
            {t('admin_ops.direction_debit', { defaultValue: '− Quitar' })}
          </button>
        </div>
      </div>

      <label className="mt-4 flex flex-col gap-1">
        <span className={label}>{t('admin_ops.amount_label', { defaultValue: 'Monto (TriciCoin)' })}</span>
        <input
          ref={amountRef}
          type="number"
          inputMode="numeric"
          min={1}
          max={10_000_000}
          step={1}
          value={amountStr}
          onChange={(e) => setAmountStr(e.target.value)}
          placeholder="0"
          disabled={loading}
          className={`min-h-11 ${field}`}
        />
      </label>

      <label className="mt-3 flex flex-col gap-1">
        <span className={label}>{t('admin_ops.reason_label', { defaultValue: 'Razón (obligatorio)' })}</span>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('admin_ops.reason_placeholder', {
            defaultValue: 'Explica por qué se hace este ajuste…',
          })}
          rows={3}
          disabled={loading}
          className={`resize-none py-2 ${field}`}
        />
        <span className="text-xs text-ink-subtle">
          {t('admin_ops.reason_hint', {
            // The person reads it in the history of their wallet (00820).
            defaultValue: 'La persona lee este texto en su historial: no escribas datos de otras personas ni notas internas. También queda en la auditoría y se envía al correo del equipo.',
          })}
        </span>
      </label>

      {valid && (
        <div className="mt-3 rounded-lg border border-line bg-surface-sunken/50 p-3">
          <p className={`font-semibold ${label}`}>{t('admin_ops.preview', { defaultValue: 'Vista previa' })}</p>
          <p className="mt-1 text-sm text-ink">
            {direction === 'credit' ? '+' : '−'}
            <span className="font-mono">{amount.toLocaleString('es-CU')}</span>
            <span className="ml-1 text-ink-muted">{TRICICOIN_NAME}</span>
            <span className="mx-2 text-ink-subtle">→</span>
            <span className="text-ink-muted">
              {accountType === 'tricicoin' || accountType === 'driver_cash'
                ? t('admin_ops.preview_driver', { defaultValue: 'saldo de trabajo del conductor' })
                : t('admin_ops.preview_customer', { defaultValue: 'saldo del pasajero' })}
            </span>
          </p>
        </div>
      )}
    </AdminDialog>
  );
}
