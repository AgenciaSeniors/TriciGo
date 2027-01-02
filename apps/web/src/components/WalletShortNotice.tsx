'use client';

import { useTranslation } from '@tricigo/i18n/web';
import './part-card.css';

/**
 * TG-81: TriciCoin is selected and the balance does not cover the ride
 * (walletCoversFare). Said before the rider taps "Solicitar", with the two
 * ways out. The page used to send the rider to /wallet on the tap without
 * a word.
 */
export function WalletShortNotice({ onRecharge, onPayCash }: { onRecharge: () => void; onPayCash: () => void }) {
  const { t } = useTranslation('web');
  return (
    <div role="alert" className="part-card" style={{ marginTop: '0.75rem' }}>
      <p className="part-title">
        {t('book.wallet_short_msg', { defaultValue: 'No tienes saldo suficiente. Recarga o paga en efectivo.' })}
      </p>
      <div className="part-buttons">
        <button type="button" className="part-btn" onClick={onRecharge}>
          {t('book.wallet_short_recharge', { defaultValue: 'Recargar' })}
        </button>
        <button type="button" className="part-btn part-btn--primary" onClick={onPayCash}>
          {t('book.wallet_short_pay_cash', { defaultValue: 'Pagar en efectivo' })}
        </button>
      </div>
    </div>
  );
}
