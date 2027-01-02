'use client';

import { useEffect, useMemo, useState } from 'react';
import { launchPulseService, panelMetricPeriod, panelMetricsService } from '@tricigo/api';
import { adminService } from '@tricigo/api/services/admin';
import { formatCUP, formatTriciCoin, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { createBrowserClient } from '@/lib/supabase-server';
import { usePanelRole } from '@/lib/panelRole';
import { exportToCsv } from '@/lib/exportCsv';
import { formatAdminDate } from '@/lib/formatDate';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { MetricPeriod, useMetricPeriod } from '@/components/panel/MetricPeriod';
import { ProductFailuresSection } from '@/components/panel/ProductFailuresSection';
import { PushReach } from '@/components/panel/PushReach';
import { ReportBars } from '@/components/panel/ReportBars';
import { RidesByProvinceSection } from '@/components/panel/RidesByProvinceSection';
import { PAYMENT_LABEL, SERVICE_TYPE_LABEL, labelFor } from '@/lib/labels';
import { getStatusLabel } from '@/lib/status-registry';
import { Download } from 'lucide-react';
import { TestAccountsNote } from '@/components/ui/TestAccountsNote';
import { testMarkCsv } from '@/components/ui/TestChip';

/** Snapshots have independent failures and do not reload when the report period changes. */
function useSnapshot<T>(read: (signal: AbortSignal) => Promise<T>) {
  const { role, loading: roleLoading } = usePanelRole();
  const [revision, setRevision] = useState(0);
  const identity = useMemo(() => ({ role, roleLoading, revision, read }), [role, roleLoading, revision, read]);
  const [result, setResult] = useState<{ identity: typeof identity; value: T | null; error: string | null }>();
  useEffect(() => {
    if (!role || roleLoading) return;
    const controller = new AbortController();
    void read(controller.signal).then(
      value => { if (!controller.signal.aborted) setResult({ identity, value, error: null }); },
      error => { if (!controller.signal.aborted) setResult({ identity, value: null, error: getErrorMessage(error) }); },
    );
    return () => controller.abort();
  }, [identity, read, role, roleLoading]);
  const current = result?.identity === identity ? result : undefined;
  return { value: current?.value ?? null, error: current?.error ?? null, loading: !!role && !roleLoading && !current, retry: () => setRevision(n => n + 1) };
}

const readWallet = (signal: AbortSignal) => adminService.getWalletStats(signal).then(value => {
  if (![value.total_in_circulation, value.pending_redemptions_count, value.pending_redemptions_amount].every(n => typeof n === 'number' && Number.isFinite(n))) throw new Error('Missing wallet statistics');
  return value;
});
const readUtilization = (signal: AbortSignal) => adminService.getDriverUtilization(signal).then(value => {
  if (![value?.busy, value?.idle, value?.offline].every(n => typeof n === 'number' && Number.isFinite(n))) throw new Error('Missing driver utilization');
  return value;
});
const readReach = (_signal: AbortSignal) => launchPulseService.getPulse(1);
const COLORS = ['bg-primary-500', 'bg-green-500', 'bg-amber-500', 'bg-blue-500', 'bg-red-400'];

export default function ReportsPage() {
  const { t } = useTranslation('admin');
  const { role, loading: roleLoading } = usePanelRole();
  const { period, selectPeriod } = useMetricPeriod();
  const [revision, setRevision] = useState(0);
  const identity = useMemo(() => ({ period, revision, role, roleLoading }), [period, revision, role, roleLoading]);
  type Report = Awaited<ReturnType<typeof panelMetricsService.getReports>>;
  const [result, setResult] = useState<{ identity: typeof identity; data: Report | null; error: string | null }>();
  const current = result?.identity === identity ? result : undefined;
  const report = current?.data;
  const complete = report?.state === 'complete' ? report : null;
  const wallet = useSnapshot(readWallet);
  const utilization = useSnapshot(readUtilization);
  const reach = useSnapshot(readReach);
  const [health, setHealth] = useState<{ apiOk: boolean; dbOk: boolean } | null>(null);

  useEffect(() => {
    let canceled = false;
    if (!role || roleLoading) return;
    void panelMetricsService.getReports(period).then(data => {
      if (canceled) return;
      // A request crossing Havana midnight belongs to a new selection as a whole.
      const latest = panelMetricPeriod(period.selection);
      if (latest.start !== period.start || latest.end !== period.end) { selectPeriod(period.selection); return; }
      setResult({ identity, data, error: null });
    }, error => { if (!canceled) setResult({ identity, data: null, error: getErrorMessage(error) }); });
    return () => { canceled = true; };
  }, [identity, period, role, roleLoading, selectPeriod]);

  useEffect(() => {
    let canceled = false;
    if (!role || roleLoading) return;
    async function load() {
      const [api, db] = await Promise.allSettled([
        fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/health-check`),
        createBrowserClient().from('panel_rides').select('id', { count: 'exact', head: true }),
      ]);
      if (!canceled) setHealth({ apiOk: api.status === 'fulfilled' && api.value.ok, dbOk: db.status === 'fulfilled' && !db.value.error });
    }
    void load();
    const interval = setInterval(() => void load(), 30_000);
    return () => { canceled = true; clearInterval(interval); };
  }, [role, roleLoading]);

  const exportCSV = () => {
    if (!complete) return;
    exportToCsv(complete.rows.map(row => ({
      ...row,
      service_type: labelFor(t, SERVICE_TYPE_LABEL, row.service_type ?? ''),
      payment_method: labelFor(t, PAYMENT_LABEL, row.payment_method ?? ''),
      status: getStatusLabel('ride', row.status, t),
      // TG-143: every ride stays in the export, marked as in the lists («sin dato» before 00777).
      test_mark: testMarkCsv(t, row.customer_is_test, row.driver_is_test),
    })), [
      { key: 'created_at', label: t('rides.csv_col_created'), format: value => formatAdminDate(String(value)) },
      { key: 'service_type', label: t('reports.csv_type') },
      { key: 'status', label: t('rides.csv_col_status') },
      { key: 'estimated_fare_cup', label: t('rides.csv_col_estimated_fare') },
      { key: 'final_fare_cup', label: t('reports.csv_final_fare_cup') },
      { key: 'payment_method', label: t('rides.csv_col_payment_method') },
      { key: 'pickup_address', label: t('rides.csv_col_origin') },
      { key: 'dropoff_address', label: t('rides.csv_col_destination') },
      { key: 'test_mark', label: t('test_accounts.csv_column') },
    ], 'report-rides');
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-10 uppercase tracking-widest text-ink-subtle">{t('reports.page_eyebrow')}</p>
          <h1 className="font-display text-page-md font-semibold text-ink">{t('reports.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t('reports.page_description')}</p>
        </div>
        <button type="button" onClick={exportCSV} disabled={!complete} className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm disabled:opacity-40">
          <Download className="h-4 w-4" aria-hidden="true" />{t('reports.export_csv')}
        </button>
      </header>
      <MetricPeriod value={period.selection} onChange={selectPeriod} period={period} />
      <p className="text-sm text-ink-muted">{t('reports.cohort_hint')}</p>
      {/* The charts say what the read did; the RPC cards below (utilization, top) follow the probe. */}
      {complete && <TestAccountsNote excluded={complete.testAccountsExcluded} />}
      {current?.error && <AdminErrorBanner message={current.error} onRetry={() => setRevision(n => n + 1)} />}
      {!current && <AdminTableSkeleton rows={4} columns={3} />}
      {report?.state === 'limited' && <p role="status" className="rounded-xl border border-amber-300 p-4 text-sm text-ink">{t('reports.limited', { cap: report.cap, total: report.total })}</p>}
      {complete && <>
        <SectionCard title={t('reports.revenue_trend')}>
          <ReportBars name="daily" label={t('reports.revenue_trend')} bars={complete.daily.map(day => ({ label: day.day, value: day.revenue, description: `${day.day}: ${formatCUP(day.revenue)} (${day.total} ${t('reports.rides_label')})` }))} />
        </SectionCard>
        <SectionCard title={t('reports.revenue_forecast')} description={complete.forecast.length > 0 ? `${t('reports.prediction_next_7_days')}: ${formatCUP(complete.forecast.reduce((sum, day) => sum + day.revenue, 0))}` : undefined}>
          {complete.forecast.length > 0 ? <ReportBars name="forecast" label={t('reports.revenue_forecast')} bars={complete.forecast.map(day => ({ label: day.day, value: day.revenue, description: `${day.day}: ${formatCUP(day.revenue)} (${t('reports.predicted')})` }))} /> : <p className="text-sm text-ink-muted">{t('reports.forecast_empty')}</p>}
        </SectionCard>
        <div className="grid gap-6 lg:grid-cols-2">
          {([
            { title: t('reports.rides_by_service'), rows: complete.services.map(row => ({ key: row.service_type, count: row.count, revenue: row.revenue, label: labelFor(t, SERVICE_TYPE_LABEL, row.service_type) })) },
            { title: t('reports.rides_by_payment'), rows: complete.payments.map(row => ({ key: row.payment_method, count: row.count, revenue: row.revenue, label: labelFor(t, PAYMENT_LABEL, row.payment_method) })) },
          ]).map(group => {
            const denominator = group.rows.reduce((sum, row) => sum + row.count, 0);
            return <SectionCard key={group.title} title={group.title}>
              {group.rows.length === 0 ? <p className="text-sm text-ink-muted">{t('reports.no_data')}</p> : <div className="space-y-3">{group.rows.map((row, i) => {
                const share = denominator > 0 ? row.count / denominator * 100 : 0;
                return <div key={row.key}>
                  <div className="mb-1 flex flex-wrap justify-between gap-2 text-sm"><span>{row.label}</span><span>{row.count} ({Math.round(share)}%) · {formatCUP(row.revenue)}</span></div>
                  <div className="h-2.5 rounded-full bg-surface-sunken"><div className={`h-full rounded-full ${COLORS[i % COLORS.length]}`} style={{ width: `${share}%` }} /></div>
                </div>;
              })}</div>}
            </SectionCard>;
          })}
        </div>
        <SectionCard title={t('reports.peak_hours')} description={t('reports.hours_scope', { days: period.days })}>
          <ReportBars name="hours" label={t('reports.peak_hours')} hours bars={complete.hours.map(hour => ({ label: `${hour.hour}h`, value: hour.avg_rides, description: `${hour.hour}:00 · ${hour.avg_rides} ${t('reports.avg_rides_label')}` }))} />
        </SectionCard>
      </>}
      {role && !roleLoading && <RidesByProvinceSection period={period} />}

      <section className="space-y-4">
        <div><h2 className="font-display text-xl font-semibold text-ink">{t('reports.snapshots')}</h2><p className="text-sm text-ink-muted">{t('reports.snapshot_hint')}</p></div>
        <PushReach now={reach.value?.now ?? null} loading={reach.loading} error={reach.error} onRetry={reach.retry} />
        <SectionCard title={t('reports.driver_utilization')} description={t('reports.utilization_scope')}>
          {utilization.error && <AdminErrorBanner message={utilization.error} onRetry={utilization.retry} />}
          {utilization.loading && <AdminTableSkeleton rows={2} columns={2} />}
          {utilization.value && (() => {
            const value = utilization.value;
            const total = value.busy + value.idle + value.offline;
            return <div className="space-y-3">
              <div className="flex h-6 overflow-hidden rounded-full">{(['busy', 'idle', 'offline'] as const).map((key, i) => <div key={key} className={COLORS[i]} style={{ width: `${total > 0 ? value[key] / total * 100 : 0}%` }} title={`${t(`reports.util_${key}`)}: ${value[key]}`} />)}</div>
              <dl className="grid grid-cols-3 gap-3 text-sm">{(['busy', 'idle', 'offline'] as const).map(key => <div key={key}><dt className="text-ink-muted">{t(`reports.util_${key}`)}</dt><dd>{value[key]}</dd></div>)}</dl>
            </div>;
          })()}
        </SectionCard>
        <SectionCard title={t('reports.section_finance')}>
          {wallet.error && <AdminErrorBanner message={wallet.error} onRetry={wallet.retry} />}
          {wallet.loading && <AdminTableSkeleton rows={2} columns={3} />}
          {wallet.value && <dl className="grid gap-4 md:grid-cols-3">
            <div><dt className="text-sm text-ink-muted">{t('reports.circulation')}</dt><dd className="text-xl font-semibold">{formatTriciCoin(wallet.value.total_in_circulation)}</dd></div>
            <div><dt className="text-sm text-ink-muted">{t('reports.pending_redemptions')}</dt><dd className="text-xl font-semibold">{wallet.value.pending_redemptions_count}</dd></div>
            <div><dt className="text-sm text-ink-muted">{t('reports.pending_amount')}</dt><dd className="text-xl font-semibold">{formatTriciCoin(wallet.value.pending_redemptions_amount)}</dd></div>
          </dl>}
        </SectionCard>
        <SectionCard title={t('reports.section_health_title')} description={t('reports.section_health_description')}>
          <dl className="grid grid-cols-2 gap-3 text-sm">{(['apiOk', 'dbOk'] as const).map(key => <div key={key}><dt className="text-ink-muted">{t(key === 'apiOk' ? 'reports.health_api' : 'reports.health_db')}</dt><dd>{!health ? t('metrics.unavailable') : t(health[key] ? 'reports.health_ok' : 'reports.health_down')}</dd></div>)}</dl>
        </SectionCard>
      </section>
      {role && !roleLoading && <ProductFailuresSection key={role} days={period.days} />}
    </div>
  );
}
