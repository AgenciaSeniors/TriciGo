'use client';

import { useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { panelMetricPeriod, panelMetricsService, TEST_ACCOUNTS_UNAVAILABLE, type PanelFunnel } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { MetricPeriod, useMetricPeriod } from '@/components/panel/MetricPeriod';
import { TestAccountsNote } from '@/components/ui/TestAccountsNote';

export default function FunnelPage() {
  const { t, i18n } = useTranslation('admin');
  const { period, selectPeriod } = useMetricPeriod();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ period: typeof period; revision: number; data?: PanelFunnel; error?: string; unavailable?: boolean }>();
  useEffect(() => {
    let active = true;
    void panelMetricsService.getFunnel(period).then(data => {
      if (!active) return;
      const latest = panelMetricPeriod(period.selection);
      if (latest.start !== period.start || latest.end !== period.end) { selectPeriod(period.selection); return; }
      setResult({ period, revision, data });
    }).catch(error => {
      if (!active) return;
      // TG-143: before 00777 the funnel cannot leave out test accounts; say so, never show zeros.
      if ((error as { code?: string } | null)?.code === TEST_ACCOUNTS_UNAVAILABLE) setResult({ period, revision, unavailable: true });
      else setResult({ period, revision, error: getErrorMessage(error) });
    });
    return () => { active = false; };
  }, [period, revision, selectPeriod]);
  const current = result?.period === period && result.revision === revision ? result : undefined;
  const data = current?.data;
  const unavailable = t('metrics.unavailable');
  const steps = data ? [
    { key: 'requests', label: t('funnel.step_requests'), count: data.requests, rate: null, denominator: '' },
    { key: 'quoted', label: t('funnel.step_quoted'), count: data.quoted, rate: data.quotedRate, denominator: t('funnel.of_requests') },
    { key: 'dispatched', label: t('funnel.step_dispatched'), count: data.dispatched, rate: data.dispatchedRate, denominator: t('funnel.of_requests') },
    { key: 'accepted', label: t('funnel.recorded_acceptances'), count: data.accepted, rate: null, denominator: '' },
    { key: 'completed', label: t('funnel.completed_accepted'), count: data.completed, rate: data.completionRate, denominator: t('funnel.of_acceptances') },
  ] : [];
  const maximum = Math.max(1, ...steps.map(step => step.count));
  const rateText = (rate: number | null) => rate === null ? unavailable : `${rate.toFixed(1)}%`;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-subtle">{t('funnel.page_eyebrow')}</p>
        <h1 className="font-display text-[26px] font-semibold text-ink">{t('funnel.title')}</h1>
        <p className="mt-1 text-[13px] text-ink-muted">{t('funnel.cohort_description')}</p>
        {data && <TestAccountsNote excluded className="mt-1 text-[12px] text-ink-subtle" />}
      </div>
      <MetricPeriod value={period.selection} onChange={selectPeriod} period={period} allowLastWeek />
      {!current && <p role="status">{t('common.loading')}</p>}
      {current?.unavailable && <p role="status" data-testid="funnel-unavailable"
        className="rounded-xl border border-line bg-surface p-5 text-[13px] text-ink">{t('test_accounts.unavailable')}</p>}
      {current?.error && <DataEmptyState icon={TrendingUp} tone="danger" title={t('funnel.load_error_title')}
        body={current.error} action={{ label: t('funnel.retry'), onClick: () => setRevision(value => value + 1) }} />}
      {data && <>
        <SectionCard title={t('funnel.section_visual_title')} description={t('funnel.recorded_acceptance_hint')}>
          <div className="flex flex-col gap-3 py-2">
            {steps.map(step => <div key={step.key} data-funnel-step={step.key} className="flex flex-col gap-1">
              <div className="flex flex-wrap justify-between gap-2 text-[13px]">
                <span>{step.label}</span><span>{step.count.toLocaleString(i18n.language)}</span>
              </div>
              <div className="h-3 overflow-hidden rounded bg-surface-sunken">
                <div className="h-full bg-primary-500" style={{ width: `${step.count / maximum * 100}%` }} />
              </div>
              {step.denominator && <p className="text-[12px] text-ink-muted">{rateText(step.rate)} {step.denominator}</p>}
            </div>)}
          </div>
        </SectionCard>
        <SectionCard title={t('funnel.section_table_title')}>
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr className="border-b border-line">
              <th className="p-2 text-left">{t('funnel.col_step')}</th><th className="p-2 text-right">{t('funnel.col_volume')}</th>
              <th className="p-2 text-right">{t('funnel.col_conversion')}</th>
            </tr></thead>
            <tbody>{steps.map(step => <tr key={step.key} className="border-b border-line">
              <td className="p-2">{step.label}</td><td className="p-2 text-right">{step.count.toLocaleString(i18n.language)}</td>
              <td className="p-2 text-right">{step.denominator ? `${rateText(step.rate)} ${step.denominator}` : unavailable}</td>
            </tr>)}</tbody>
          </table></div>
        </SectionCard>
        <SectionCard title={t('funnel.outcomes_title')}>
          <p>{t('funnel.created_completed')}: {data.createdCompleted}</p>
          <p>{t('funnel.canceled_accepted')}: {data.canceled}</p>
          <p>{t('funnel.open_accepted')}: {data.open}</p>
          <p className="mt-2 text-[12px] text-ink-muted">{t('funnel.pulse_comparison')}: {unavailable}</p>
        </SectionCard>
      </>}
    </div>
  );
}
