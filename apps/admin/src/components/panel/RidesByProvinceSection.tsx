'use client';

import { useEffect, useMemo, useState } from 'react';
import { MapPinned } from 'lucide-react';
import { AppError, panelMetricsService, PROVINCE_REPORT_UNAVAILABLE, type MetricPeriodBounds, type ProvinceReportRow } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { rideProvinceLabel } from '@/lib/labels';

/**
 * Rides and active drivers of the period by province (TG-33, 00880). Its own read: the charts above have
 * a limit of rides and this table does not, and either one can fail alone.
 */
export function RidesByProvinceSection({ period }: { period: MetricPeriodBounds }) {
  const { t, i18n } = useTranslation('admin');
  const [attempt, setAttempt] = useState(0);
  // The answer belongs to the period and the attempt that asked for it: a late one is never shown.
  const asked = useMemo(() => ({ period, attempt }), [period, attempt]);
  const [answer, setAnswer] = useState<{ asked: typeof asked; rows?: ProvinceReportRow[]; error?: unknown }>();
  useEffect(() => {
    let canceled = false;
    let reading = false;
    const read = () => {
      if (reading) return;
      reading = true;
      void panelMetricsService.getProvinceReport(asked.period).then(
        (rows) => { if (!canceled) setAnswer({ asked, rows }); },
        // Numbers already on screen stay when a later read of them fails; the next return tries again.
        (error: unknown) => {
          if (!canceled) setAnswer((shown) => (shown?.asked === asked && shown.rows ? shown : { asked, error }));
        },
      ).finally(() => { reading = false; });
    };
    // Coming back to the tab fires both events: the second one finds the read of the first.
    const onReturn = () => { if (document.visibilityState !== 'hidden') read(); };
    read();
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      canceled = true;
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [asked]);
  const current = answer?.asked === asked ? answer : undefined;

  const number = new Intl.NumberFormat(i18n.language);
  const count = (id: 'requested' | 'completed' | 'withoutDriver' | 'activeDrivers', header: string): DataColumn<ProvinceReportRow> => ({
    id,
    header,
    align: 'right',
    mono: true,
    cell: (row) => {
      const value = row[id];
      return value === null ? <span title={t('reports.province_drivers_unknown')}>—</span> : number.format(value);
    },
  });
  const columns: DataColumn<ProvinceReportRow>[] = [
    { id: 'province', header: t('reports.province_col'), cell: (row) => rideProvinceLabel(t, row.province), primary: true },
    count('requested', t('reports.province_requested')),
    count('completed', t('reports.province_completed')),
    count('withoutDriver', t('reports.province_without_driver')),
    count('activeDrivers', t('reports.province_active_drivers')),
  ];

  const unavailable = current?.error instanceof AppError && current.error.code === PROVINCE_REPORT_UNAVAILABLE;
  return (
    <section data-testid="rides-by-province" className="space-y-3">
      <div>
        <h2 className="font-display text-xl font-semibold text-ink">{t('reports.province_title')}</h2>
        <p className="text-sm text-ink-muted">{t('reports.province_hint')}</p>
      </div>
      {unavailable ? (
        <p role="status" className="text-sm text-ink-muted">{t('metrics.unavailable')}</p>
      ) : (
        <DataTable<ProvinceReportRow>
          columns={columns}
          rows={current?.rows ?? []}
          keyField="province"
          loading={!current}
          error={current?.error === undefined ? null : getErrorMessage(current.error)}
          onRetry={() => setAttempt((n) => n + 1)}
          empty={{ icon: MapPinned, title: t('reports.province_empty_title'), body: t('reports.province_empty_body') }}
          density="dense"
        />
      )}
    </section>
  );
}
