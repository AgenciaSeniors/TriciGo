'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Ban, Download, FileText, PauseCircle, SearchCheck, XCircle } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import {
  driverCancellationService,
  type DriverCancellationRow,
  type DriverCancellationSummary,
} from '@tricigo/api';
import type { DriverCancellationKind } from '@tricigo/types';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { useToast } from '@/components/ui/AdminToast';
import { exportToCsv } from '@/lib/exportCsv';
import { formatAdminDate } from '@/lib/formatDate';
import { usePanelCan } from '@/lib/usePanelCan';
import { opsErrorMessage } from '@/lib/opsErrors';

// Drivers who cancel rides (00726, TG-64). Admins, operators and marketing read the totals, the
// reasons and the list (with the text the driver wrote); admins and operators review a
// cancellation and can lift its pause of offers. Data: admin_driver_cancellation_summary,
// admin_driver_cancellations and ops_review_driver_cancellation. Test accounts are left out.

type View = 'all' | 'review';
type Days = '7' | '30' | '90';
const DAYS: Days[] = ['7', '30', '90'];
const LIMIT = 200;

/** The reasons a cancellation can carry, in the order the driver sees them, then the older ones. */
const REASON_LABELS: Record<string, string> = {
  too_far: 'La recogida está muy lejos',
  accepted_by_mistake: 'Aceptó por error',
  rider_asked: 'El pasajero pidió cancelar',
  cant_find_rider: 'No encuentra al pasajero o la dirección está mal',
  breakdown: 'Avería',
  safety: 'Seguridad',
  emergency: 'Emergencia',
  changed_plans: 'Cambio de planes',
  other: 'Otro motivo',
  no_show: 'El pasajero no apareció',
  passenger_gone: 'El pasajero no está',
  driver_delay: 'Demora',
  wrong_price: 'Precio',
};

const KIND_LABELS: Record<DriverCancellationKind, string> = {
  counted: 'Contó',
  quick_repeat: 'Contó (soltó otra vez rápido)',
  grace: 'No contó: recién aceptado',
  exempt_reason: 'No contó: motivo exento',
  no_show_verified: 'No contó: esperó en la recogida',
  trip_done: 'Viaje hecho y cancelado',
  history: 'Antes de la pausa',
};

const STATUS_LABELS: Record<string, string> = {
  accepted: 'Recién aceptado',
  driver_en_route: 'En camino',
  arrived_at_pickup: 'En la recogida',
  in_progress: 'Con el pasajero',
};

const REVIEW_LABELS: Record<string, string> = {
  trip_done: 'El GPS llegó al destino',
  exempt_repeat: 'Usó motivos exentos seguido',
  repeat: '3 o más en la semana',
};

function sinceAccept(seconds: number | null): string {
  if (seconds == null) return '';
  if (seconds < 60) return `${seconds} s`;
  const min = Math.round(seconds / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)} %` : '0 %';
}

export default function DriverCancellationsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { can } = usePanelCan();
  const canReview = can('drivers.review');

  const [view, setView] = useState<View>('all');
  const [days, setDays] = useState<Days>('30');
  const [reason, setReason] = useState<string>('');
  const [driver, setDriver] = useState<{ id: string; name: string | null } | null>(null);
  const [summary, setSummary] = useState<DriverCancellationSummary | null>(null);
  const [rows, setRows] = useState<DriverCancellationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const request = useRef(0);

  const reasonLabel = useCallback((code: string | null) => (code
    ? t(`driver_cancellations.reason_${code}`, { defaultValue: REASON_LABELS[code] ?? code })
    : t('driver_cancellations.reason_none', { defaultValue: 'Sin motivo' })), [t]);

  const load = useCallback(async (silent = false) => {
    const id = ++request.current;
    if (!silent) setLoading(true);
    try {
      const [s, list] = await Promise.all([
        driverCancellationService.summary(Number(days)),
        driverCancellationService.list({
          days: Number(days),
          reason: reason || null,
          driverProfileId: driver?.id ?? null,
          needsReview: view === 'review' ? true : null,
          limit: LIMIT,
        }),
      ]);
      if (id !== request.current) return;
      setSummary(s);
      setRows(list.rows);
      setTotal(list.total);
      setError(null);
    } catch (err) {
      if (id !== request.current) return;
      if (!silent) {
        setRows([]);
        setSummary(null);
      }
      setError(opsErrorMessage(err, t));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [days, reason, driver, view, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const review = useCallback(async (row: DriverCancellationRow, liftPause: boolean) => {
    if (busy) return;
    setBusy(row.id);
    try {
      const res = await driverCancellationService.review(row.id, liftPause);
      showToast('success', res.pauseLifted
        ? t('driver_cancellations.toast_lifted', { defaultValue: 'Pausa quitada: el conductor vuelve a recibir ofertas' })
        : t('driver_cancellations.toast_reviewed', { defaultValue: 'Marcada como revisada' }));
      void load(true);
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
    } finally {
      setBusy(null);
    }
  }, [busy, load, showToast, t]);

  const tabs: StatusTab<View>[] = useMemo(() => [
    { id: 'all', label: t('driver_cancellations.tab_all', { defaultValue: 'Todas' }) },
    {
      id: 'review',
      label: t('driver_cancellations.tab_review', { defaultValue: 'Por revisar' }),
      count: summary?.cancellations.pending_review,
    },
  ], [summary, t]);

  const now = Date.now();
  const columns: DataColumn<DriverCancellationRow>[] = useMemo(() => [
    {
      id: 'driver',
      header: t('driver_cancellations.col_driver', { defaultValue: 'Conductor' }),
      primary: true,
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <Link href={`/drivers/${r.driver_profile_id}`} className="truncate font-medium text-ink hover:underline">
            {r.driver_name?.trim() || t('driver_cancellations.no_name', { defaultValue: 'Sin nombre' })}
          </Link>
          <span className="text-11 text-ink-muted">{formatAdminDate(r.created_at)}</span>
        </span>
      ),
    },
    {
      id: 'reason',
      header: t('driver_cancellations.col_reason', { defaultValue: 'Motivo' }),
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="text-ink">{reasonLabel(r.reason_code)}</span>
          {r.note && <span className="whitespace-pre-wrap text-12 text-ink-muted">“{r.note}”</span>}
        </span>
      ),
    },
    {
      id: 'moment',
      header: t('driver_cancellations.col_moment', { defaultValue: 'Momento' }),
      hideBelow: 'md',
      cell: (r) => (
        <span className="flex flex-col text-12">
          <span className="text-ink">{r.from_status ? (STATUS_LABELS[r.from_status] ?? r.from_status) : '—'}</span>
          <span className="text-ink-muted">
            {[
              r.seconds_since_accept != null
                ? t('driver_cancellations.after_accept', { time: sinceAccept(r.seconds_since_accept), defaultValue: '{{time}} después de aceptar' })
                : null,
              r.distance_to_pickup_m != null
                ? t('driver_cancellations.from_pickup', { km: (r.distance_to_pickup_m / 1000).toFixed(1), defaultValue: 'a {{km}} km de la recogida' })
                : null,
            ].filter(Boolean).join(' · ')}
          </span>
        </span>
      ),
    },
    {
      id: 'result',
      header: t('driver_cancellations.col_result', { defaultValue: 'Resultado' }),
      cell: (r) => {
        const pausedNow = !!r.pause_until && Date.parse(r.pause_until) > now;
        return (
          <span className="flex flex-col gap-0.5 text-12">
            <span className={r.counted ? 'font-medium text-amber-800 dark:text-amber-400' : 'text-ink'}>
              {t(`driver_cancellations.kind_${r.kind}`, { defaultValue: KIND_LABELS[r.kind] ?? r.kind })}
            </span>
            {r.pause_minutes != null && (
              <span className="text-ink-muted">
                {pausedNow
                  ? t('driver_cancellations.paused_until', { date: formatAdminDate(r.pause_until!), defaultValue: 'Sin ofertas hasta {{date}}' })
                  : t('driver_cancellations.pause_minutes', { n: r.pause_minutes, defaultValue: 'Pausa de {{n}} min' })}
              </span>
            )}
            {r.needs_review && !r.reviewed_at && r.review_reason && (
              <span className="text-red-700 dark:text-red-400">
                {t(`driver_cancellations.review_${r.review_reason}`, { defaultValue: REVIEW_LABELS[r.review_reason] })}
              </span>
            )}
            {r.reviewed_at && (
              <span className="text-emerald-700 dark:text-emerald-400">
                {t('driver_cancellations.reviewed', { defaultValue: 'Revisada' })}
                {r.review_note ? `: ${r.review_note}` : ''}
              </span>
            )}
          </span>
        );
      },
    },
    ...(canReview ? [{
      id: 'actions',
      header: t('driver_cancellations.col_actions', { defaultValue: 'Acciones' }),
      align: 'right' as const,
      cell: (r: DriverCancellationRow) => {
        const pausedNow = !!r.pause_until && Date.parse(r.pause_until) > now;
        const open = r.needs_review && !r.reviewed_at;
        if (!pausedNow && !open) return null;
        return (
          <span className="inline-flex flex-wrap justify-end gap-1.5">
            {pausedNow && (
              <button
                type="button"
                onClick={() => void review(r, true)}
                disabled={busy !== null}
                className="min-h-8 rounded-lg border border-line px-2.5 py-1 text-12 font-medium text-ink hover:bg-surface-sunken disabled:cursor-not-allowed disabled:text-ink-subtle"
              >
                {t('driver_cancellations.action_lift', { defaultValue: 'Quitar pausa' })}
              </button>
            )}
            {open && (
              <button
                type="button"
                onClick={() => void review(r, false)}
                disabled={busy !== null}
                className="min-h-8 rounded-lg bg-primary-700 px-2.5 py-1 text-12 font-medium text-white hover:bg-primary-800 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-subtle"
              >
                {t('driver_cancellations.action_reviewed', { defaultValue: 'Marcar revisada' })}
              </button>
            )}
          </span>
        );
      },
    }] : []),
  ], [busy, canReview, now, reasonLabel, review, t]);

  const exportCsv = () => {
    exportToCsv(
      rows.map((r) => ({
        date: formatAdminDate(r.created_at),
        driver: r.driver_name ?? '',
        reason: reasonLabel(r.reason_code),
        note: r.note ?? '',
        moment: r.from_status ? (STATUS_LABELS[r.from_status] ?? r.from_status) : '',
        seconds_since_accept: r.seconds_since_accept ?? '',
        distance_to_pickup_m: r.distance_to_pickup_m ?? '',
        result: KIND_LABELS[r.kind] ?? r.kind,
        pause_minutes: r.pause_minutes ?? '',
        service_type: r.service_type ?? '',
      })),
      [
        { key: 'date', label: 'Fecha' },
        { key: 'driver', label: 'Conductor' },
        { key: 'reason', label: 'Motivo' },
        { key: 'note', label: 'Texto del conductor' },
        { key: 'moment', label: 'Momento' },
        { key: 'seconds_since_accept', label: 'Segundos desde que aceptó' },
        { key: 'distance_to_pickup_m', label: 'Metros a la recogida' },
        { key: 'result', label: 'Resultado' },
        { key: 'pause_minutes', label: 'Pausa (min)' },
        { key: 'service_type', label: 'Servicio' },
      ],
      `cancelaciones-conductores-${days}d`,
    );
  };

  const rides = summary?.rides;
  const c = summary?.cancellations;
  const reasonsTotal = (summary?.by_reason ?? []).reduce((acc, x) => acc + x.count, 0);
  // One width for every count, the longest one: with each its own, the bars were not on the same scale.
  const reasonCount = (count: number) => `${count} · ${pct(count, reasonsTotal)}`;
  const reasonCountWidth = `${Math.max(7, ...(summary?.by_reason ?? []).map((x) => reasonCount(x.count).length))}ch`;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-13 text-ink-muted">
        {t('driver_cancellations.intro', {
          defaultValue:
            'Viajes que canceló el conductor después de aceptarlos, con el motivo y lo que escribió. Una cancelación que cuenta deja al conductor sin ofertas un rato (15 min la 1.ª de la semana, 1 h la 2.ª, 24 h desde la 3.ª). No cuentan las de los primeros 2 minutos, las de avería, seguridad o emergencia, ni la del pasajero que no apareció si el conductor esperó en la recogida.',
        })}
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          tone="warning"
          icon={Ban}
          label={t('driver_cancellations.kpi_canceled', { defaultValue: 'Cancelados por conductores' })}
          value={String(rides?.canceled_by_driver ?? 0)}
          hint={t('driver_cancellations.kpi_canceled_hint', {
            pct: pct(rides?.canceled_by_driver ?? 0, rides?.accepted ?? 0),
            accepted: rides?.accepted ?? 0,
            defaultValue: '{{pct}} de {{accepted}} viajes aceptados',
          })}
          loading={loading && !summary}
        />
        <KpiCard
          tone="default"
          icon={XCircle}
          label={t('driver_cancellations.kpi_rider', { defaultValue: 'Cancelados por pasajeros' })}
          value={String((rides?.canceled_by_rider_after_accept ?? 0) + (rides?.canceled_by_rider_searching ?? 0))}
          hint={t('driver_cancellations.kpi_rider_hint', {
            after: rides?.canceled_by_rider_after_accept ?? 0,
            searching: rides?.canceled_by_rider_searching ?? 0,
            defaultValue: '{{after}} con conductor · {{searching}} buscando',
          })}
          loading={loading && !summary}
        />
        <KpiCard
          tone="danger"
          icon={PauseCircle}
          label={t('driver_cancellations.kpi_paused', { defaultValue: 'Pausas de ofertas' })}
          value={String(c?.paused ?? 0)}
          hint={t('driver_cancellations.kpi_paused_hint', {
            counted: c?.counted ?? 0,
            defaultValue: '{{counted}} cancelaciones contaron',
          })}
          loading={loading && !summary}
        />
        <KpiCard
          tone="primary"
          icon={SearchCheck}
          label={t('driver_cancellations.kpi_review', { defaultValue: 'Por revisar' })}
          value={String(c?.pending_review ?? 0)}
          hint={t('driver_cancellations.kpi_review_hint', {
            notes: c?.with_note ?? 0,
            defaultValue: '{{notes}} con texto del conductor',
          })}
          loading={loading && !summary}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,max(20rem,40%)),1fr))]">
        <section className="rounded-2xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-eyebrow-lg font-medium uppercase tracking-wide text-ink-muted">
            {t('driver_cancellations.reasons_title', { defaultValue: 'Motivos' })}
          </h2>
          {(summary?.by_reason ?? []).length === 0 ? (
            <p className="text-13 text-ink-muted">{t('driver_cancellations.none', { defaultValue: 'Ninguna en este período.' })}</p>
          ) : (
            <ul className="space-y-2">
              {summary!.by_reason.map((x) => (
                <li key={x.reason_code ?? 'none'}>
                  <button
                    type="button"
                    onClick={() => setReason(x.reason_code ?? 'none')}
                    className="flex w-full flex-wrap items-center gap-x-3 text-left text-13"
                  >
                    <span className="w-48 max-w-full shrink-0 truncate text-ink">{reasonLabel(x.reason_code)}</span>
                    <span data-track className="h-2 flex-[1_1_3rem] overflow-hidden rounded-full bg-surface-sunken">
                      <span
                        className="block h-full rounded-full bg-primary-500"
                        style={{ width: `${reasonsTotal ? (x.count / reasonsTotal) * 100 : 0}%` }}
                      />
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-right font-mono text-ink" style={{ width: reasonCountWidth }} data-tabular>
                      {reasonCount(x.count)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-eyebrow-lg font-medium uppercase tracking-wide text-ink-muted">
            {t('driver_cancellations.drivers_title', { defaultValue: 'Conductores que más cancelan' })}
          </h2>
          {(summary?.top_drivers ?? []).length === 0 ? (
            <p className="text-13 text-ink-muted">{t('driver_cancellations.none', { defaultValue: 'Ninguna en este período.' })}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[16rem] text-13">
                <thead>
                  <tr className="text-left text-11 uppercase tracking-wide text-ink-muted">
                    <th className="pb-2 font-medium">{t('driver_cancellations.col_driver', { defaultValue: 'Conductor' })}</th>
                    <th className="pb-2 text-right font-medium">{t('driver_cancellations.col_cancelled', { defaultValue: 'Canceló' })}</th>
                    <th className="pb-2 text-right font-medium">{t('driver_cancellations.col_accepted', { defaultValue: 'Aceptó' })}</th>
                    <th className="pb-2 text-right font-medium">{t('driver_cancellations.col_completed', { defaultValue: 'Terminó' })}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary!.top_drivers.map((d) => (
                    <tr key={d.driver_profile_id} className="border-t border-line">
                      <td className="py-1.5">
                        <button
                          type="button"
                          onClick={() => setDriver({ id: d.driver_profile_id, name: d.driver_name })}
                          className="text-left text-ink hover:underline"
                        >
                          {d.driver_name?.trim() || t('driver_cancellations.no_name', { defaultValue: 'Sin nombre' })}
                        </button>
                      </td>
                      <td className="py-1.5 text-right font-mono" data-tabular>{d.cancellations}</td>
                      <td className="py-1.5 text-right font-mono" data-tabular>{d.accepted}</td>
                      <td className="py-1.5 text-right font-mono" data-tabular>{d.completed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <FilterBar
        tabs={tabs}
        activeTab={view}
        onTabChange={setView}
        actions={
          <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {driver && (
              <button
                type="button"
                onClick={() => setDriver(null)}
                className="h-8 rounded-lg border border-line px-2.5 text-12 text-ink hover:bg-surface-sunken"
              >
                {t('driver_cancellations.driver_filter', {
                  name: driver.name ?? '—',
                  defaultValue: 'Conductor: {{name}} ✕',
                })}
              </button>
            )}
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label={t('driver_cancellations.reason_label', { defaultValue: 'Motivo' })}
              className="h-8 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink"
            >
              <option value="">{t('driver_cancellations.reason_all', { defaultValue: 'Todos los motivos' })}</option>
              {Object.keys(REASON_LABELS).map((code) => (
                <option key={code} value={code}>{reasonLabel(code)}</option>
              ))}
              <option value="none">{reasonLabel(null)}</option>
            </select>
            <select
              value={days}
              onChange={(e) => setDays(e.target.value as Days)}
              aria-label={t('driver_cancellations.days_label', { defaultValue: 'Período' })}
              className="h-8 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink"
            >
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {t('driver_cancellations.days_n', { n: d, defaultValue: 'Últimos {{n}} días' })}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={exportCsv}
              disabled={rows.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-12 text-ink hover:bg-surface-sunken disabled:cursor-not-allowed disabled:text-ink-subtle"
            >
              <Download className="h-3.5 w-3.5" />
              {t('driver_cancellations.export', { defaultValue: 'Exportar CSV' })}
            </button>
          </span>
        }
      />

      {total > rows.length && (
        <p className="text-12 text-ink-muted">
          {t('driver_cancellations.truncated', {
            shown: rows.length,
            total,
            defaultValue: 'Se muestran las {{shown}} más recientes de {{total}}. Filtra por motivo, conductor o período para ver el resto.',
          })}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void load()}
        empty={{
          icon: FileText,
          title: view === 'review'
            ? t('driver_cancellations.empty_review', { defaultValue: 'Nada por revisar en este período' })
            : t('driver_cancellations.empty', { defaultValue: 'Ningún conductor canceló en este período' }),
        }}
        filtered={Boolean(reason || driver)}
        onClearFilters={() => {
          setReason('');
          setDriver(null);
        }}
      />
    </div>
  );
}
