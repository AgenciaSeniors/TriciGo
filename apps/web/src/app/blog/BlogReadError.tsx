'use client';

import { useTranslation } from '@tricigo/i18n/web';

export default function BlogReadError() {
  const { t } = useTranslation('common');
  return (
    <div>
      <p role="alert" style={{ marginBottom: '1rem', color: 'var(--text-primary)' }}>
        {t('ui.error_state.description')}
      </p>
      {/* Reload the original search and revalidate the cached index document. */}
      <button type="button" className="btn-base btn-primary-solid" onClick={() => window.location.reload()}>
        {t('retry')}
      </button>
    </div>
  );
}
