'use client';

import { useCallback, useEffect, useState } from 'react';
import { panelMetricPeriod, serverNowMs, type MetricPeriodBounds, type MetricPeriodSelection } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';

/** Keep every consumer on one selection and as-of instant, refreshing together at midnight. */
export function useMetricPeriod(initial: MetricPeriodSelection = 30) {
  const [period, setPeriod] = useState(() => panelMetricPeriod(initial));
  useEffect(() => {
    let midnight: ReturnType<typeof setTimeout>;
    const refresh = () => {
      setPeriod(previous => {
        const next = panelMetricPeriod(previous.selection);
        return next.start === previous.start && next.end === previous.end ? previous : next;
      });
      // Every selection refreshes at today's real end, including a complete-week selection.
      clearTimeout(midnight);
      midnight = setTimeout(refresh, Math.max(1, Date.parse(panelMetricPeriod(1).end) - serverNowMs()));
    };
    refresh();
    const timer = setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(midnight);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const selectPeriod = useCallback((selection: MetricPeriodSelection) => setPeriod(panelMetricPeriod(selection)), []);
  return { period, selectPeriod };
}

export function MetricPeriod({ value, onChange, period, allowLastWeek = false }: {
  value: MetricPeriodSelection;
  onChange: (value: MetricPeriodSelection) => void;
  period: MetricPeriodBounds;
  allowLastWeek?: boolean;
}) {
  const { t } = useTranslation('admin');
  return (
    <div className="flex flex-wrap items-center gap-3 text-12 text-ink-muted">
      <label className="flex max-w-full flex-wrap items-center gap-2">
        <span>{t('metrics.choose_period')}</span>
        <select aria-label={t('metrics.choose_period')} value={value}
          onChange={event => onChange(event.target.value === 'last-week' ? 'last-week' : Number(event.target.value) as MetricPeriodSelection)}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-ink">
          {[7, 30, 90].map(days => <option key={days} value={days}>{t('metrics.last_days', { count: days })}</option>)}
          {allowLastWeek && <option value="last-week">{t('metrics.last_complete_week')}</option>}
        </select>
      </label>
      <span>{t('metrics.date_range', { start: period.startDay, end: period.endDay })}</span>
    </div>
  );
}
