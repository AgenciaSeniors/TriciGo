'use client';

import { useTranslation } from '@tricigo/i18n';

export function RecordSectionState({ loading, retry }: { loading?: boolean; retry?: () => void }) {
  const { t } = useTranslation('admin');
  return <div className="text-sm text-ink-muted" aria-busy={!!loading}>
    <p>{t(loading ? 'records.loading' : 'panel_view.not_available')}</p>
    {!loading && retry && <button type="button" onClick={retry} className="mt-2 text-primary-700 hover:underline dark:text-primary-400">{t('records.retry')}</button>}
  </div>;
}
