'use client';

import { useTranslation } from '@tricigo/i18n/web';
import type { RideSplit } from '@tricigo/types';
import { formatCUP, formatPhoneForDisplay } from '@tricigo/utils';

export function SplitChargeRows({ splits }: { splits: readonly RideSplit[] }) {
  const { t } = useTranslation('rider');
  return splits.map((split) => (
    split.payment_status === 'paid' && split.amount_trc != null && (
      <div key={split.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', paddingTop: '0.5rem' }}>
        <span>{split.user_name || formatPhoneForDisplay(split.user_phone) || '…'}</span>
        <span>{t('ride.split_wallet_charge')}: {formatCUP(split.amount_trc)}</span>
      </div>
    )
  ));
}
