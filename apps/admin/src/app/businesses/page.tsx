'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2 } from 'lucide-react';
import { corporateService, fleetService } from '@tricigo/api';
import { formatTriciCoin, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { CorporateAccountStatus } from '@tricigo/types';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { StatusBadge } from '@/components/data/StatusBadge';
import { contactWasErased } from '@/lib/companyContact';
import { formatAdminDate } from '@/lib/formatDate';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { useUrlFilter } from '@/hooks/useUrlFilter';

type DirectoryAccount = Awaited<ReturnType<typeof corporateService.listDirectoryPage>>['rows'][number];
const PAGE_SIZE = 20;

const STATUS_IDS: readonly CorporateAccountStatus[] = ['pending', 'approved', 'suspended', 'rejected'];
type Filter = 'all' | CorporateAccountStatus;

export default function BusinessesPage() {
  const { t } = useTranslation('admin');
  const [tab, setTab] = useState<Filter>('all');
  const [accounts, setAccounts] = useState<DirectoryAccount[]>([]);
  const [fleetAccountIds, setFleetAccountIds] = useState<Set<string>>(new Set());
  const [pendingDrivers, setPendingDrivers] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(0);
  useUrlFilter('status', STATUS_IDS, setTab);
  const beginRequest = useRequestGuard();

  const TABS: StatusTab<Filter>[] = useMemo(() => [
    { id: 'all', label: t('businesses.filter_all', { defaultValue: 'Todas' }) },
    { id: 'pending', label: t('businesses.filter_pending', { defaultValue: 'Pendientes' }), tone: 'warning' },
    { id: 'approved', label: t('businesses.filter_approved', { defaultValue: 'Aprobadas' }), tone: 'success' },
    { id: 'suspended', label: t('businesses.filter_suspended', { defaultValue: 'Suspendidas' }), tone: 'danger' },
    { id: 'rejected', label: t('businesses.filter_rejected', { defaultValue: 'Rechazadas' }) },
  ], [t]);

  const fetchAccounts = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const { rows: data, hasMore: more } = await corporateService.listDirectoryPage(
        tab === 'all' ? undefined : tab, page,
      );
      if (!isLatest()) return;
      // A fleet request sent from the app is only flagged is_fleet_owner once
      // approved; until then its driver_fleets row is what marks it.
      const [withFleet, pending] = await Promise.all([
        fleetService.getAccountIdsWithFleet(data.map((a) => a.id)),
        fleetService.getPendingMemberCounts(data),
      ]);
      if (!isLatest()) return;
      setAccounts(data);
      setHasMore(more);
      setFleetAccountIds(withFleet);
      setPendingDrivers(pending);
    } catch (err) {
      if (!isLatest()) return;
      setAccounts([]);
      setHasMore(false);
      setFleetAccountIds(new Set());
      setPendingDrivers(new Map());
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [tab, page, beginRequest]);

  useEffect(() => {
    void fetchAccounts();
  }, [fetchAccounts]);

  const columns: DataColumn<DirectoryAccount>[] = [
    {
      id: 'name',
      header: t('businesses.col_company', { defaultValue: 'Empresa' }),
      cell: (a) => (
        <span className="font-medium text-ink inline-flex items-center gap-2">
          {a.name}
          {(a.is_fleet_owner || fleetAccountIds.has(a.id)) && (
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
              Flota
            </span>
          )}
          {pendingDrivers.has(a.id) && (
            <span className="whitespace-nowrap rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400">
              {t('businesses.pending_drivers', { count: pendingDrivers.get(a.id) })}
            </span>
          )}
        </span>
      ),
      primary: true,
    },
    {
      id: 'contact_phone',
      header: t('businesses.col_contact', { defaultValue: 'Contacto' }),
      cell: (a) => a.contact_phone || a.contact_email
        || (contactWasErased(a, a.is_fleet_owner || fleetAccountIds.has(a.id))
          ? <span className="font-sans text-ink-muted">{t('businesses.contact_erased_short')}</span>
          : <span className="text-ink-subtle">—</span>),
      mono: true,
      hideBelow: 'md',
      width: '170px',
    },
    {
      id: 'status',
      header: t('businesses.col_status', { defaultValue: 'Estado' }),
      cell: (a) => <StatusBadge domain="corporate" status={a.status} />,
      width: '160px',
    },
    {
      id: 'spent',
      header: t('businesses.col_spent', { defaultValue: 'Gastado · mes' }),
      cell: (a) => (
        <span className="font-medium text-ink">
          {formatTriciCoin(a.current_month_spent)}
          {a.monthly_budget_trc > 0 && (
            <span className="text-[11px] text-ink-subtle"> / {formatTriciCoin(a.monthly_budget_trc)}</span>
          )}
        </span>
      ),
      align: 'right',
      mono: true,
      hideBelow: 'md',
      width: '200px',
      secondary: true,
    },
    {
      id: 'created_at',
      header: t('businesses.col_created', { defaultValue: 'Creada' }),
      cell: (a) => <span className="text-ink-muted">{formatAdminDate(a.created_at)}</span>,
      hideBelow: 'lg',
      width: '170px',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
          {t('businesses.page_eyebrow', { defaultValue: 'Crecimiento · aliados' })}
        </p>
        <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
          {t('businesses.title', { defaultValue: 'Empresas aliadas' })}
        </h1>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">
          {t('businesses.page_description', { defaultValue: 'Cuentas corporativas de TriciGo: viajes con presupuesto mensual y flota compartida.' })}
        </p>
      </div>

      <FilterBar<Filter>
        sticky
        tabs={TABS}
        activeTab={tab}
        onTabChange={(id) => {
          setTab(id);
          setPage(0);
        }}
      />

      <DataTable<DirectoryAccount>
        columns={columns}
        rows={accounts}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void fetchAccounts()}
        empty={{
          icon: Building2,
          title: t('businesses.empty_title', { defaultValue: 'Sin empresas aliadas' }),
          body: t('businesses.empty_body', { defaultValue: 'Cuando se sume una cuenta corporativa, va a aparecer aquí.' }),
        }}
        // Each state is a filter: «Sin empresas aliadas» under «Suspendidas» would be false.
        filtered={tab !== 'all'}
        onClearFilters={() => {
          setTab('all');
          setPage(0);
        }}
        rowHref={(a) => `/businesses/${a.id}`}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore }}
        onPaginationChange={(next) => setPage(next.page)}
      />
    </div>
  );
}
