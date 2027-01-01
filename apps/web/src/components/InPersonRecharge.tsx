'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { useSupportWhatsApp } from '@/lib/useSupportPhone';

/**
 * Paying a top-up in person goes through support (TG-35): a line that says so and a link to their
 * WhatsApp with the request written.
 */
export function InPersonRecharge() {
  const { t } = useTranslation('common');
  const href = useSupportWhatsApp(t('wallet.recharge_in_person_message'));
  return (
    <>
      {t('wallet.recharge_in_person')}{' '}
      <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
        {t('wallet.recharge_support_link')}
      </a>
    </>
  );
}
