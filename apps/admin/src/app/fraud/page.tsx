'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Shield, ShieldCheck, X } from 'lucide-react';
import { caseOpsService, fraudService } from '@tricigo/api';
import type { FraudAlert } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { PersonCell } from '@/components/data/PersonCell';
import { useTranslation } from '@tricigo/i18n';
import { isOpsStaleError, opsErrorMessage } from '@/lib/opsErrors';
import { usePanelCan } from '@/lib/usePanelCan';
import { useToast } from '@/components/ui/AdminToast';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { formatAdminDate } from '@/lib/formatDate';
import { FraudAlertDetails } from '@/components/panel/FraudAlertDetails';
import { FRAUD_TYPE_LABEL, SEVERITY_LABEL, labelFor } from '@/lib/labels';

type Filter = 'unresolved' | 'all';

// Rows per read. A full page of resolved rows cannot confirm that nothing is pending.
const PAGE_LIMIT = 100;

/** The last read that finished, or the one in flight, with the tab it was for. */
interface AlertRead {
  filter: Filter;
  status: 'loading' | 'ok' | 'error';
  alerts: FraudAlert[];
  error: string | null;
}

const SEVERITY_CLASS: Record<string, string> = {
  low: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  medium: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  high: 'bg-orange-500/10 text-orange-800 dark:text-orange-400',
  critical: 'bg-red-600 text-white',
};

export default function FraudAlertsPage() {
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const { showToast } = useToast();

  const [filter, setFilter] = useState<Filter>('unresolved');
  const [read, setRead] = useState<AlertRead>({ filter: 'unresolved', status: 'loading', alerts: [], error: null });
  // TG-262: only the newest read of the selected tab may change what the page shows.
  const filterRef = useRef<Filter>('unresolved');
  const readIdRef = useRef(0);
  const mountedRef = useRef(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolveModalId, setResolveModalId] = useState<string | null>(null);

  const TABS: StatusTab<Filter>[] = useMemo(() => [
    { id: 'unresolved', label: t('fraud.filter_label_unresolved', { defaultValue: 'Sin resolver' }), tone: 'danger' },
    { id: 'all', label: t('fraud.filter_label_all', { defaultValue: 'Todas' }) },
  ], [t]);

  // A finished read whose ID is no longer current is ignored.
  const invalidateRead = useCallback(() => {
    readIdRef.current += 1;
  }, []);

  // Reads the tab selected when it runs, so a late action refreshes the tab on screen.
  const fetchAlerts = useCallback(async () => {
    if (!mountedRef.current) return;
    const id = ++readIdRef.current;
    const current = filterRef.current;
    setRead({ filter: current, status: 'loading', alerts: [], error: null });
    try {
      const data = await fraudService.getFraudAlerts({
        resolved: current === 'unresolved' ? false : undefined,
        limit: PAGE_LIMIT,
      });
      if (!mountedRef.current || id !== readIdRef.current) return;
      setRead({ filter: current, status: 'ok', alerts: data, error: null });
    } catch (err) {
      if (!mountedRef.current || id !== readIdRef.current) return;
      setRead({ filter: current, status: 'error', alerts: [], error: getErrorMessage(err) });
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      invalidateRead();
    };
  }, [invalidateRead]);

  // Initial load and every tab change. The cleanup drops the read of the tab being left.
  useEffect(() => {
    void fetchAlerts();
    return invalidateRead;
  }, [filter, fetchAlerts, invalidateRead]);

  const handleTabChange = (next: Filter) => {
    if (next === filterRef.current) return;
    filterRef.current = next;
    setFilter(next);
  };

  const current = read.filter === filter;
  const alerts = current ? read.alerts : [];
  const loading = !current || read.status === 'loading';
  const error = current ? read.error : null;

  // TG-263: a count only from a successful read of this tab. null hides the summary.
  const unresolvedCount = useMemo(() => {
    if (!current || read.status !== 'ok') return null;
    const count = read.alerts.filter((a) => !a.resolved).length;
    if (count === 0 && read.alerts.length >= PAGE_LIMIT) return null;
    return count;
  }, [current, read]);

  const handleResolve = async (alertId: string) => {
    setResolving(alertId);
    try {
      await caseOpsService.resolveFraudAlert(alertId, resolutionNote);
      setResolveModalId(null);
      setResolutionNote('');
      // Refetch so the resolved alert drops out of the "Sin resolver" tab.
      await fetchAlerts();
      showToast('success', t('fraud.toast_resolved', { defaultValue: 'Alerta marcada como resuelta' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      if (isOpsStaleError(err)) {
        setResolveModalId(null);
        void fetchAlerts();
      }
    } finally {
      setResolving(null);
    }
  };

  const columns: DataColumn<FraudAlert>[] = useMemo(
    () => [
      {
        id: 'alert_type',
        header: t('fraud.col_type', { defaultValue: 'Tipo' }),
        cell: (a) => (
          <span className="font-medium text-ink">
            {labelFor(t, FRAUD_TYPE_LABEL, a.alert_type)}
          </span>
        ),
        primary: true,
      },
      {
        id: 'user_id',
        header: t('people.user'),
        cell: (a) => <PersonCell id={a.user_id} person={a.user} />,
      },
      {
        id: 'severity',
        header: t('fraud.col_severity', { defaultValue: 'Severidad' }),
        cell: (a) => {
          const className = SEVERITY_CLASS[a.severity] ?? 'bg-surface-sunken text-ink-muted';
          return (
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${className}`}
            >
              {labelFor(t, SEVERITY_LABEL, a.severity)}
            </span>
          );
        },
        width: '110px',
      },
      {
        id: 'resolved',
        header: t('fraud.col_status', { defaultValue: 'Estado' }),
        cell: (a) =>
          a.resolved ? (
            <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              {t('fraud.status_resolved', { defaultValue: 'Resuelta' })}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-400">
              {t('fraud.status_pending', { defaultValue: 'Pendiente' })}
            </span>
          ),
        width: '120px',
      },
      {
        id: 'details',
        header: t('fraud.col_details', { defaultValue: 'Detalles' }),
        cell: (a) => <FraudAlertDetails details={a.details} />,
        secondary: true,
      },
      {
        id: 'created_at',
        header: t('fraud.col_date', { defaultValue: 'Fecha' }),
        cell: (a) => <span className="text-ink-muted">{formatAdminDate(a.created_at)}</span>,
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('fraud.page_eyebrow', { defaultValue: 'Operación · antifraude' })}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('fraud.title', { defaultValue: 'Alertas de fraude' })}
          </h1>
          {unresolvedCount !== null && (
            <p className="mt-0.5 text-[12.5px] text-ink-muted">
              {unresolvedCount > 0
                ? `${unresolvedCount} ${unresolvedCount === 1
                    ? t('fraud.pending_one', { defaultValue: 'alerta pendiente' })
                    : t('fraud.pending_many', { defaultValue: 'alertas pendientes' })} ${t('fraud.pending_suffix', { defaultValue: 'de revisión' })}`
                : t('fraud.zero_pending', { defaultValue: 'Sin alertas pendientes. Buena señal.' })}
            </p>
          )}
        </div>
      </div>

      <FilterBar<Filter>
        sticky
        tabs={TABS}
        activeTab={filter}
        onTabChange={handleTabChange}
      />

      <DataTable<FraudAlert>
        columns={columns}
        rows={alerts}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void fetchAlerts()}
        empty={{
          icon: filter === 'unresolved' ? ShieldCheck : Shield,
          title: filter === 'unresolved'
            ? t('fraud.empty_unresolved_title', { defaultValue: 'Sin alertas activas' })
            : t('fraud.empty_all_title', { defaultValue: 'Sin alertas registradas' }),
          body:
            filter === 'unresolved'
              ? t('fraud.empty_unresolved_body', { defaultValue: 'Nada pendiente de revisión. El sistema no detectó fraude reciente.' })
              : t('fraud.empty_all_body', { defaultValue: 'Todavía no hay alertas para mostrar en este alcance.' }),
          tone: 'success',
        }}
        rowActions={can('moderation.act') ? [
          {
            label: t('fraud.resolve', { defaultValue: 'Resolver' }),
            visible: (a) => !a.resolved,
            onClick: (a) => setResolveModalId(a.id),
          },
        ] : undefined}
      />

      {/* Resolve modal */}
      {resolveModalId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fraud-resolve-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setResolveModalId(null);
              setResolutionNote('');
            }
          }}
        >
          <div className="relative my-auto max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-line bg-surface-elevated shadow-elev-3">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-subtle">
                  {t('fraud.section_eyebrow', { defaultValue: 'Antifraude' })}
                </p>
                <h3 id="fraud-resolve-title" className="font-display text-title-md font-semibold text-ink">
                  {t('fraud.resolve_title', { defaultValue: 'Resolver alerta' })}
                </h3>
              </div>
              <button
                onClick={() => {
                  setResolveModalId(null);
                  setResolutionNote('');
                }}
                aria-label={t('fraud.close', { defaultValue: 'Cerrar' })}
                className="rounded-md p-1.5 text-ink-muted hover:bg-surface-sunken hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="px-5 py-4">
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                  {t('fraud.resolve_note_label', { defaultValue: 'Nota de resolución' })}{' '}
                  <span className="normal-case text-ink-subtle">
                    {t('fraud.resolve_optional', { defaultValue: '(opcional)' })}
                  </span>
                </span>
                <textarea
                  rows={4}
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder={t('fraud.resolve_note_placeholder', { defaultValue: '¿Qué se encontró? ¿Qué se hizo?' })}
                  className="rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-none"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
              <button
                onClick={() => {
                  setResolveModalId(null);
                  setResolutionNote('');
                }}
                className="rounded-full border border-line bg-surface px-4 py-1.5 text-[12px] font-medium text-ink hover:bg-surface-sunken"
              >
                {t('fraud.cancel', { defaultValue: 'Cancelar' })}
              </button>
              <button
                onClick={() => handleResolve(resolveModalId)}
                disabled={resolving === resolveModalId}
                className="rounded-full bg-ink px-4 py-1.5 text-[12px] font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {resolving === resolveModalId
                  ? t('fraud.resolving', { defaultValue: 'Resolviendo…' })
                  : t('fraud.mark_resolved', { defaultValue: 'Marcar como resuelta' })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
