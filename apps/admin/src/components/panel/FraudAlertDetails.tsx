'use client';

import { useTranslation } from '@tricigo/i18n';
import { FRAUD_DETAIL_LABEL, labelFor } from '@/lib/labels';

const EVIDENCE_LIMIT = 6000;
export function FraudAlertDetails({ details }: { details: unknown }) {
  const { t } = useTranslation('admin');
  if (!details || typeof details !== 'object' || Array.isArray(details)) return <p>{t('panel_view.not_available')}</p>;
  const entries = Object.entries(details);
  const known = entries.filter(([key, value]) => Object.hasOwn(FRAUD_DETAIL_LABEL, key) && ['number', 'string', 'boolean'].includes(typeof value));
  const technical = entries.length !== known.length;
  let evidence = '';
  if (technical) {
    try { evidence = JSON.stringify(details, null, 2).slice(0, EVIDENCE_LIMIT); }
    catch { return <p>{t('panel_view.not_available')}</p>; }
  }
  return <div className="max-w-md space-y-2 break-words text-xs text-ink-muted">
    {known.length ? <dl className="space-y-1">{known.map(([key, value]) => <div key={key} className="flex flex-wrap gap-x-2">
      <dt className="font-medium">{labelFor(t, FRAUD_DETAIL_LABEL, key)}: </dt><dd className="max-w-full break-all">{String(value).slice(0, 500)}{key === 'cancellation_rate' ? '%' : ''}</dd>
    </div>)}</dl> : <p>{t('records.unknown_alert')}</p>}
    {technical && <details><summary className="cursor-pointer text-primary-700">{t('records.alert_data')}</summary>
      <pre className="mt-2 max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-all rounded bg-surface-sunken p-3">{evidence}</pre>
      {evidence.length === EVIDENCE_LIMIT && <p>{t('records.evidence_truncated')}</p>}
    </details>}
  </div>;
}
