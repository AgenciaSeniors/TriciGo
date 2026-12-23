'use client';

import { useEffect, useRef, useState } from 'react';
import { DollarSign, TrendingUp, Users, Wallet } from 'lucide-react';
import { adminService } from '@tricigo/api/services/admin';
import { panelMetricPeriod, shiftHavanaDate } from '@tricigo/api';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { PersonCell } from '@/components/data/PersonCell';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { getDashboardMetricsShared } from '@/lib/dashboardMetrics';
import { usePanelRole } from '@/lib/panelRole';
import { useMetricPeriod } from '@/components/panel/MetricPeriod';
import { TestAccountsNote } from '@/components/ui/TestAccountsNote';

type PlatformEarnings = Awaited<ReturnType<typeof adminService.getPlatformEarnings>>;
type TopDriver = Awaited<ReturnType<typeof adminService.getTopDrivers>>[number];

export default function EarningsPage() {
  const { t } = useTranslation('admin');
  const { role, loading: roleLoading } = usePanelRole();
  const authorized = !roleLoading && (role === 'admin' || role === 'super_admin');
  const { period, selectPeriod } = useMetricPeriod(1);
  const [revision, setRevision] = useState(0);
  const key = `${role}:${authorized}:${period.start}:${revision}`;
  const identity = useRef(key);
  identity.current = key;
  const [earningsResult, setEarningsResult] = useState<{ key: string; value?: PlatformEarnings; error?: string }>();
  const [todayResult, setTodayResult] = useState<{ key: string; value: number | null; error?: string }>();
  const [driversResult, setDriversResult] = useState<{ key: string; rows: TopDriver[]; error?: string }>();
  const earnings = earningsResult?.key === key ? earningsResult.value ?? null : null;
  const today = todayResult?.key === key ? todayResult.value : null;
  const drivers = driversResult?.key === key ? driversResult : undefined;
  const earningsError = earningsResult?.key === key ? earningsResult.error : undefined;
  const todayError = todayResult?.key === key ? todayResult.error : undefined;
  const refresh = () => setRevision(previous => previous + 1);

  useEffect(() => {
    if (!authorized) return;
    let canceled = false;
    const current = () => {
      if (canceled || identity.current !== key) return false;
      if (panelMetricPeriod(1).start !== period.start) {
        selectPeriod(1);
        return false;
      }
      return true;
    };
    void adminService.getPlatformEarnings().then(value => {
      if (current()) setEarningsResult({ key, value });
    }).catch(error => {
      if (current()) setEarningsResult({ key, error: getErrorMessage(error) });
    });
    void getDashboardMetricsShared().then(value => {
      if (current()) setTodayResult({ key, value: value.commission_today });
    }).catch(error => {
      if (current()) setTodayResult({ key, value: null, error: getErrorMessage(error) });
    });
    void adminService.getTopDrivers(10).then(rows => {
      if (current()) setDriversResult({ key, rows });
    }).catch(error => {
      if (current()) setDriversResult({ key, rows: [], error: getErrorMessage(error) });
    });
    return () => { canceled = true; };
  }, [authorized, key, period.start, selectPeriod]);

  const since = shiftHavanaDate(period.startDay, -7).slice(5).split('-').reverse().join('/');
  const unavailable = t('metrics.unavailable');
  const columns: DataColumn<TopDriver>[] = [
    { id: 'driver_name', header: t('earnings.col_driver'), primary: true,
      cell: row => <PersonCell driver id={row.driver_id} person={{ full_name: row.driver_name }} /> },
    { id: 'rides_count', header: t('earnings.col_rides'), align: 'right', mono: true, width: '110px', cell: row => row.rides_count },
    { id: 'rating', header: t('earnings.col_rating'), align: 'right', mono: true, width: '100px', hideBelow: 'md',
      cell: row => row.rating == null ? unavailable : `★ ${row.rating.toFixed(1)}` },
    { id: 'revenue', header: t('earnings.lifetime_revenue'), align: 'right', mono: true, width: '190px', secondary: true,
      cell: row => formatCUP(row.revenue) },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">{t('earnings.page_eyebrow')}</p>
          <h1 className="font-display text-[26px] font-semibold text-ink md:text-[30px]">{t('earnings.title')}</h1>
          <p className="mt-1 text-[12.5px] text-ink-muted">{t('earnings.metrics_description')}</p>
        </div>
        {earnings && <span className="rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] text-ink">
          {t('earnings.commission_rate', { pct: Math.round(earnings.commission_rate * 100) })}
        </span>}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label={t('earnings.kpi_balance')} value={earnings ? formatCUP(earnings.platform_balance) : unavailable}
          hint={t('earnings.balance_snapshot')} tone="primary" loading={authorized && earningsResult?.key !== key} icon={Wallet} />
        <KpiCard label={t('earnings.kpi_today')} value={today == null ? unavailable : formatCUP(today)}
          hint={t('home.commission_today_hint')} loading={authorized && todayResult?.key !== key} icon={DollarSign} />
        <KpiCard label={t('earnings.since_date', { date: since })} value={earnings ? formatCUP(earnings.earnings_this_week) : unavailable}
          hint={t('earnings.commission_window', { start: shiftHavanaDate(period.startDay, -7), end: period.endDay })}
          loading={authorized && earningsResult?.key !== key} icon={TrendingUp} />
        <KpiCard label={t('earnings.kpi_month')} value={earnings ? formatCUP(earnings.earnings_this_month) : unavailable}
          hint={t('earnings.commission_basis')} loading={authorized && earningsResult?.key !== key} icon={TrendingUp} />
      </div>
      {/* TG-143: commissions leave out test customers' rides; the balance is the real wallet (E4). */}
      <TestAccountsNote />
      {(earningsError || todayError) && <div role="alert" className="rounded-lg border border-danger/40 p-3 text-sm text-danger">
        <p>{earningsError || todayError}</p><button type="button" onClick={refresh}>{t('common.retry')}</button>
      </div>}
      <section>
        <h2 className="mb-2 font-display text-lg font-semibold text-ink">{t('earnings.top_drivers_title')}</h2>
        <TestAccountsNote className="mb-2 text-[11.5px] text-ink-subtle" />
        <p className="mb-3 text-[12px] text-ink-muted">{t('earnings.lifetime_scope')}</p>
        <DataTable<TopDriver> columns={columns} rows={drivers?.rows ?? []} keyField="driver_id"
          loading={authorized && !drivers} error={drivers?.error} onRetry={refresh}
          // The page's notice above already reads the outage out (Eduardo, 23/12).
          announceError={!(earningsError || todayError)}
          empty={{ icon: Users, tone: 'default', title: t('earnings.empty_top_title'), body: t('earnings.empty_top_body') }} />
      </section>
    </div>
  );
}
