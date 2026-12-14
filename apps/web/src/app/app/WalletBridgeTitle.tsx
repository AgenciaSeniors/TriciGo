'use client';

import { useTranslation } from '@tricigo/i18n/web';

/**
 * The page's name for screen readers on the wallet bridges (/app/client/wallet,
 * /app/driver/wallet), while nothing else is shown. A client component so the
 * layouts, which are server components, can show it in the reader's language.
 */
export function WalletBridgeTitle() {
  const { t } = useTranslation('web');
  return <h1 className="sr-only">{t('app_bridge.wallet_page_title', { defaultValue: 'Tu recarga en TriciGo' })}</h1>;
}
