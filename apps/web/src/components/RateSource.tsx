import type { CSSProperties } from 'react';
import { useTranslation } from '@tricigo/i18n/web';

/**
 * Where the USD/CUP rate comes from. elTOQUE's terms ask to be named as the source, so it goes once
 * in each page that shows its rate, or dollars worked out with it, right under the first of them (TG-489).
 */
export function RateSource({ style }: { style?: CSSProperties }) {
  const { t } = useTranslation('common');
  return (
    <p style={{ margin: 0, fontSize: '0.75rem', lineHeight: 1.45, color: 'var(--text-tertiary)', ...style }}>
      {t('wallet.rate_source', { defaultValue: 'Tasa informal de elTOQUE' })}
    </p>
  );
}
