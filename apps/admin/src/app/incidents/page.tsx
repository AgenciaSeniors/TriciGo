'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { adminService } from '@tricigo/api/services/admin';
import { caseOpsService, panelReadService } from '@tricigo/api';
import type { IncidentDecision } from '@tricigo/api';
import type { IncidentStatus } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { opsErrorMessage } from '@/lib/opsErrors';
import { usePanelCan } from '@/lib/usePanelCan';
import { useToast } from '@/components/ui/AdminToast';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { StatusBadge } from '@/components/data/StatusBadge';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { formatAdminDate } from '@/lib/formatDate';
import { INCIDENT_TYPE_LABEL, labelFor } from '@/lib/labels';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { useUrlFilter } from '@/hooks/useUrlFilter';

const PAGE_SIZE = 20;

const STATUS_IDS = ['open', 'investigating', 'resolved'] as const;
type StatusFilter = 'all' | (typeof STATUS_IDS)[number];

type Severity = 'critical' | 'high' | 'medium' | 'low';

const SEVERITY_CLASS: Record<Severity, string> = {
  critical: 'bg-red-600 text-white',
  high: 'bg-red-500/10 text-red-700 dark:text-red-400',
  medium: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  low: 'bg-surface-sunken text-ink-muted',
};

type Incident = {
  id: string;
  type: string;
  severity: string;
  status: string;
  ride_id: string | null;
  reported_by: string;
  against_user_id: string | null;
  description: string;
  created_at: string;
};

export default function IncidentsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { can, ready } = usePanelCan();
  // The operator reads the full incidents (00668) and works them (00673).
  const fullData = can('detail.full');
  const canAct = can('cases.act');

  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  useUrlFilter('status', STATUS_IDS, setStatusFilter);

  const STATUS_TABS: StatusTab<StatusFilter>[] = useMemo(() => [
    { id: 'all', label: t('incidents.filter_label_all', { defaultValue: 'Todos' }) },
    { id: 'open', label: t('incidents.filter_label_open', { defaultValue: 'Abiertos' }), tone: 'danger' },
    { id: 'investigating', label: t('incidents.filter_label_investigating', { defaultValue: 'En investigación' }), tone: 'warning' },
    { id: 'resolved', label: t('incidents.filter_label_resolved', { defaultValue: 'Resueltos' }), tone: 'success' },
  ], [t]);

  const severityLabel = useCallback((sev: Severity): string => {
    switch (sev) {
      case 'critical': return t('incidents.severity_critical', { defaultValue: 'Crítica' });
      case 'high': return t('incidents.severity_high', { defaultValue: 'Alta' });
      case 'medium': return t('incidents.severity_medium', { defaultValue: 'Media' });
      case 'low': return t('incidents.severity_low', { defaultValue: 'Baja' });
    }
  }, [t]);

  const beginRequest = useRequestGuard();

  const fetchIncidents = useCallback(async () => {
    // Wait for the role: marketing reads the panel view, which leaves out evidence and notes.
    if (!ready) return;
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const status = statusFilter === 'all' ? undefined : statusFilter;
      const { rows, hasMore: more } = fullData
        ? await adminService.getIncidentPage(status, page, PAGE_SIZE)
        : await panelReadService.getIncidentPage(status, page, PAGE_SIZE);
      if (!isLatest()) return;
      if (!rows.length && page > 0) {
        // A report may have moved out of this filter while the page was open.
        setPage(page - 1);
        return;
      }
      setIncidents(rows as unknown as Incident[]);
      setHasMore(more);
    } catch (err) {
      if (!isLatest()) return;
      setIncidents([]);
      setHasMore(false);
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [page, statusFilter, beginRequest, fullData, ready]);

  useEffect(() => {
    void fetchIncidents();
  }, [fetchIncidents]);

  const advanceStatus = useCallback(
    async (incident: Incident, next: IncidentDecision, successMsg: string) => {
      try {
        // Bound to the status on screen: the server refuses with incident_changed if it moved.
        await caseOpsService.updateIncident(incident.id, next, incident.status as IncidentStatus);
        showToast('success', successMsg);
      } catch (err) {
        showToast('error', opsErrorMessage(err, t));
      }
      // Refetch instead of patching in place so the incident drops out of
      // the active tab (e.g. "Abiertos") when its status no longer matches.
      await fetchIncidents();
    },
    [showToast, fetchIncidents, t],
  );

  const columns: DataColumn<Incident>[] = useMemo(
    () => [
      {
        id: 'type',
        header: t('incidents.col_type', { defaultValue: 'Tipo' }),
        cell: (i) => <span className="font-medium text-ink">{labelFor(t, INCIDENT_TYPE_LABEL, i.type)}</span>,
        primary: true,
      },
      {
        id: 'severity',
        header: t('incidents.col_severity', { defaultValue: 'Severidad' }),
        cell: (i) => {
          const sev = ((i.severity as Severity) ?? 'low');
          const className = SEVERITY_CLASS[sev] ?? SEVERITY_CLASS.low;
          return (
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${className}`}
            >
              {severityLabel(sev)}
            </span>
          );
        },
        width: '110px',
      },
      {
        id: 'status',
        header: t('incidents.col_status', { defaultValue: 'Estado' }),
        cell: (i) => <StatusBadge domain="incident" status={i.status} />,
        width: '170px',
      },
      {
        id: 'ride_id',
        header: t('incidents.col_ride', { defaultValue: 'Viaje' }),
        cell: (i) => (i.ride_id ? `${i.ride_id.slice(0, 8)}…` : <span className="text-ink-subtle">—</span>),
        mono: true,
        hideBelow: 'lg',
        width: '120px',
      },
      {
        id: 'description',
        header: t('incidents.col_description', { defaultValue: 'Descripción' }),
        cell: (i) => (
          <span className="block max-w-xs truncate text-ink-muted">{i.description}</span>
        ),
        hideBelow: 'lg',
        secondary: true,
      },
      {
        id: 'created_at',
        header: t('incidents.col_date', { defaultValue: 'Creado' }),
        cell: (i) => <span className="text-ink-muted">{formatAdminDate(i.created_at)}</span>,
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [t, severityLabel],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('incidents.page_eyebrow', { defaultValue: 'Operación · incidentes' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('incidents.title', { defaultValue: 'Incidentes' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('incidents.page_description', { defaultValue: 'Reportes de seguridad, conflictos y situaciones que requieren intervención.' })}
          </p>
        </div>
      </div>

      <FilterBar<StatusFilter>
        sticky
        tabs={STATUS_TABS}
        activeTab={statusFilter}
        onTabChange={(id) => {
          setStatusFilter(id);
          setPage(0);
        }}
      />

      <DataTable<Incident>
        columns={columns}
        rows={incidents}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => {
          setError(null);
          void fetchIncidents();
        }}
        empty={
          statusFilter === 'resolved'
            ? {
                icon: ShieldCheck,
                title: t('incidents.empty_resolved_title', { defaultValue: 'Sin incidentes resueltos' }),
                body: t('incidents.empty_resolved_body', { defaultValue: 'Cuando se cierre alguno, va a aparecer aquí.' }),
              }
            : {
                icon: ShieldCheck,
                title: t('incidents.empty_calm_title', { defaultValue: 'Todo en calma' }),
                body: t('incidents.empty_calm_body', { defaultValue: 'No hay incidentes abiertos en este momento. Buena señal.' }),
              }
        }
        rowActions={canAct ? [
          {
            label: t('incidents.action_investigate', { defaultValue: 'Investigar' }),
            visible: (i) => i.status === 'open',
            onClick: (i) =>
              void advanceStatus(i, 'investigating', t('incidents.toast_now_investigating', { defaultValue: 'Incidente pasado a investigación' })),
          },
          {
            label: t('incidents.action_resolve', { defaultValue: 'Resolver' }),
            visible: (i) => i.status === 'investigating',
            onClick: (i) =>
              void advanceStatus(i, 'resolved', t('incidents.toast_resolved', { defaultValue: 'Incidente resuelto' })),
          },
        ] : undefined}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore }}
        onPaginationChange={(next) => setPage(next.page)}
      />
    </div>
  );
}
