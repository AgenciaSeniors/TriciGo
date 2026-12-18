'use client';

import { useTranslation } from '@tricigo/i18n/web';

/**
 * TG-81: TriciCoin is selected and the balance does not cover the ride
 * (walletCoversFare). Said before the rider taps "Solicitar", with the two
 * ways out. The page used to send the rider to /wallet on the tap without
 * a word.
 */
export function WalletShortNotice({ onRecharge, onPayCash }: { onRecharge: () => void; onPayCash: () => void }) {
  const { t } = useTranslation('web');
  return (
    <div
      role="alert"
      style={{
        marginTop: '0.75rem',
        padding: '0.75rem',
        borderRadius: '0.75rem',
        border: '1px solid var(--primary)',
        background: 'var(--bg-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.6rem',
      }}
    >
      <p style={{ margin: 0, fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-primary)' }}>
        {t('book.wallet_short_msg', { defaultValue: 'No tienes saldo suficiente. Recarga o paga en efectivo.' })}
      </p>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button
          type="button"
          onClick={onRecharge}
          style={{
            flex: 1,
            padding: '0.6rem',
            borderRadius: '0.5rem',
            border: '1px solid var(--primary)',
            background: 'transparent',
            color: 'var(--primary-text)',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {t('book.wallet_short_recharge', { defaultValue: 'Recargar' })}
        </button>
        <button
          type="button"
          onClick={onPayCash}
          style={{
            flex: 1,
            padding: '0.6rem',
            borderRadius: '0.5rem',
            border: 'none',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {t('book.wallet_short_pay_cash', { defaultValue: 'Pagar en efectivo' })}
        </button>
      </div>
    </div>
  );
}
