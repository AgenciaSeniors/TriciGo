'use client';

import { selectPushReach, type LaunchPulseNow } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';

/** Both analytics pages render the same current registered-device fractions. */
export function PushReach({ now, loading = false, error, onRetry }: {
  now: LaunchPulseNow | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}) {
  const { t, i18n } = useTranslation('admin');
  const reach = now ? selectPushReach(now) : null;
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });

  return (
    <section className="admin-card p-5" aria-busy={loading}>
      <h2 className="font-display text-title-md font-semibold text-ink">{t('metrics.push_title')}</h2>
      <p className="mt-1 text-[12px] text-ink-muted">{t('metrics.push_scope')}</p>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      {!loading && !reach && <p className="mt-3 text-sm text-ink-muted">{t('metrics.unavailable')}</p>}
      {loading && <p className="mt-3 text-sm text-ink-muted">{t('common.loading')}</p>}
      {reach && (
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          {(['users', 'drivers'] as const).map((key) => {
            const fraction = reach[key];
            return (
              <div key={key}>
                <dt className="text-[12px] text-ink-muted">{t(`metrics.push_${key}`)}</dt>
                <dd className="mt-1 font-mono text-lg text-ink">
                  {fraction.percentage === null ? t('metrics.unavailable') : `${number.format(fraction.percentage)}%`}
                </dd>
                <dd className="font-mono text-[12px] text-ink-muted">
                  {number.format(fraction.numerator)} / {number.format(fraction.denominator)}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {error && onRetry && <button type="button" className="mt-3 text-sm text-primary-700" onClick={onRetry}>{t('common.retry')}</button>}
    </section>
  );
}
