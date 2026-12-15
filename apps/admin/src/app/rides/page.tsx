'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Route, Search } from 'lucide-react';
import { panelReadService, type PanelRide } from '@tricigo/api';
import { formatCUP, getErrorMessage, rideCharge } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { createBrowserClient } from '@/lib/supabase-server';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { ADMIN_PAGE_SIZES } from '@/components/data/DataTablePagination';
import { fetchPageWithLookahead } from '@/components/data/fetchPageWithLookahead';
import { StatusBadge } from '@/components/data/StatusBadge';
import { formatAdminDate } from '@/lib/formatDate';
import { PAYMENT_LABEL, labelFor } from '@/lib/labels';
import { getStatusLabel } from '@/lib/status-registry';
import { rideTypeLabel } from '@/lib/rideType';
import { rideCancelSummary } from '@/lib/rideCancel';
import { exportToCsv } from '@/lib/exportCsv';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { useUrlFilter } from '@/hooks/useUrlFilter';
import { canOpenPanelPath } from '@tricigo/utils/adminPanelAccess';
import { utcIsoToHavanaLocal } from '@tricigo/utils/date';
import { canAssistRide, rideAssistHref } from '@/lib/rideAssist';
import { usePanelRole } from '@/lib/panelRole';

const DEFAULT_PAGE_SIZE = 20;

const STATUS_IDS = ['searching', 'accepted', 'in_progress', 'completed', 'canceled', 'disputed'] as const;
type StatusFilter = 'all' | (typeof STATUS_IDS)[number];

const EMPTY_FILTERS = {
  serviceType: '',
  // Shipments cannot be isolated by service_type: a delivery is stored with the
  // chosen vehicle's slug, so it is indistinguishable from a normal moto/auto
  // ride there. ride_mode is the only discriminator.
  rideMode: '',
  paymentMethod: '',
  dateFrom: '',
  dateTo: '',
  search: '',
};

type AdvancedFilters = typeof EMPTY_FILTERS;

export default function RidesPage() {
  const { t } = useTranslation('admin');
  const router = useRouter();
  // "Asistir" only for roles that can open the assist page: marketing reads this list but
  // cannot (MARKETING_DENIED). The operator opens it read-only, as from the ride detail.
  const { role } = usePanelRole();
  const canOpenAssist = role != null && canOpenPanelPath(role, rideAssistHref('row'));

  const STATUS_TABS: StatusTab<StatusFilter>[] = useMemo(() => [
    { id: 'all', label: t('rides.filter_all', { defaultValue: 'Todos' }) },
    { id: 'searching', label: t('rides.filter_searching', { defaultValue: 'Buscando' }), tone: 'warning' },
    { id: 'accepted', label: t('rides.filter_accepted', { defaultValue: 'Aceptados' }), tone: 'info' },
    { id: 'in_progress', label: t('rides.filter_in_progress', { defaultValue: 'En curso' }), tone: 'primary' },
    { id: 'completed', label: t('rides.filter_completed', { defaultValue: 'Completados' }), tone: 'success' },
    { id: 'canceled', label: t('rides.filter_canceled', { defaultValue: 'Cancelados' }), tone: 'danger' },
    { id: 'disputed', label: t('rides.filter_disputed', { defaultValue: 'En disputa' }), tone: 'warning' },
  ], [t]);

  const [rides, setRides] = useState<PanelRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [hasMore, setHasMore] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [filters, setFilters] = useState<AdvancedFilters>({ ...EMPTY_FILTERS });
  const [cities, setCities] = useState<{ id: string; name: string }[]>([]);
  const [selectedCity, setSelectedCity] = useState('');
  const [sort, setSort] = useState<SortState | null>({ columnId: 'created_at', direction: 'desc' });

  // The home links its counts here: ?status=searching, ?day=today&status=canceled.
  useUrlFilter('status', STATUS_IDS, setStatusFilter);
  useUrlFilter('day', ['today'], () => {
    const today = utcIsoToHavanaLocal(new Date().toISOString()).slice(0, 10);
    setFilters((prev) => ({ ...prev, dateFrom: today, dateTo: today }));
  });

  useEffect(() => {
    const supabase = createBrowserClient();
    supabase
      .from('cities')
      .select('id, name')
      .eq('is_active', true)
      .order('name')
      .then(
        ({ data }) => { if (data) setCities(data); },
        () => { /* city filter is best-effort; ignore load failure */ },
      );
  }, []);

  // Debounce the free-text search so typing doesn't fire a fetch per keystroke.
  const debouncedSearch = useDebouncedValue(filters.search, 300);
  const beginRequest = useRequestGuard();

  const fetchRides = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const query: Record<string, string> = {};
      if (statusFilter !== 'all') query.status = statusFilter;
      if (filters.serviceType) query.serviceType = filters.serviceType;
      if (filters.rideMode) query.rideMode = filters.rideMode;
      if (filters.paymentMethod) query.paymentMethod = filters.paymentMethod;
      if (filters.dateFrom) query.dateFrom = filters.dateFrom;
      if (filters.dateTo) query.dateTo = filters.dateTo;
      if (debouncedSearch) query.search = debouncedSearch;
      if (selectedCity) query.cityId = selectedCity;
      const result = await fetchPageWithLookahead(
        (requestedPage, size) => panelReadService.getRides(query, requestedPage, size),
        page,
        pageSize,
      );
      if (!isLatest()) return;
      setRides(result.rows);
      setHasMore(result.hasMore);
    } catch (err) {
      if (!isLatest()) return;
      setRides([]);
      setHasMore(false);
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [page, pageSize, statusFilter, filters.serviceType, filters.rideMode, filters.paymentMethod, filters.dateFrom, filters.dateTo, debouncedSearch, selectedCity, beginRequest]);

  useEffect(() => {
    void fetchRides();
  }, [fetchRides]);

  // Client-side sort of the current page only (server paginates)
  const sortedRides = useMemo(() => {
    if (!sort) return rides;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof PanelRide;
    return [...rides].sort((a, b) => {
      const av = a[key] as unknown;
      const bv = b[key] as unknown;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }, [rides, sort]);

  const activeFilterCount = useMemo(
    () =>
      (Object.keys(filters) as (keyof AdvancedFilters)[]).reduce(
        (acc, k) => acc + (filters[k] ? 1 : 0),
        0,
      ) + (selectedCity ? 1 : 0),
    [filters, selectedCity],
  );

  const updateFilter = useCallback(<K extends keyof AdvancedFilters>(key: K, value: AdvancedFilters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(0);
  }, []);

  const clearFilters = useCallback(() => {
    setFilters({ ...EMPTY_FILTERS });
    setSelectedCity('');
    setPage(0);
  }, []);

  const handleExportCsv = useCallback(() => {
    exportToCsv(
      sortedRides.map((r) => ({
        ...r,
        status: getStatusLabel('ride', r.status, t),
        service_type: rideTypeLabel(t, r.service_type, r.ride_mode),
        payment_method: labelFor(t, PAYMENT_LABEL, r.payment_method),
        canceled_by_summary:
          r.status === 'canceled' ? rideCancelSummary(t, r.canceled_by_role, r.cancellation_reason, r) : '',
      })) as unknown as Record<string, unknown>[],
      [
        { key: 'pickup_address', label: t('rides.csv_col_origin', { defaultValue: 'Origen' }) },
        { key: 'dropoff_address', label: t('rides.csv_col_destination', { defaultValue: 'Destino' }) },
        { key: 'service_type', label: t('rides.col_vehicle', { defaultValue: 'Vehículo' }) },
        { key: 'status', label: t('rides.csv_col_status', { defaultValue: 'Estado' }) },
        { key: 'estimated_fare_cup', label: t('rides.csv_col_estimated_fare', { defaultValue: 'Tarifa estimada (CUP)' }) },
        { key: 'final_fare_cup', label: t('rides.csv_col_final_fare', { defaultValue: 'Tarifa final (CUP)' }) },
        { key: 'estimated_distance_m', label: t('rides.csv_col_estimated_distance', { defaultValue: 'Distancia estimada (m)' }) },
        { key: 'actual_distance_m', label: t('rides.csv_col_actual_distance', { defaultValue: 'Distancia real (m)' }) },
        { key: 'payment_method', label: t('rides.csv_col_payment_method', { defaultValue: 'Método de pago' }) },
        { key: 'created_at', label: t('rides.csv_col_created', { defaultValue: 'Creado' }) },
        { key: 'canceled_by_summary', label: t('panel_view.csv_canceled_by', { defaultValue: 'Canceló' }) },
      ],
      'rides',
    );
  }, [sortedRides, t]);

  const columns: DataColumn<PanelRide>[] = [
    {
      id: 'pickup_address',
      header: t('rides.col_route', { defaultValue: 'Ruta' }),
      truncate: { maxWidth: '15rem', text: (r) => [r.pickup_address, r.dropoff_address].filter(Boolean).join(' → ') },
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-ink">{r.pickup_address || '-'}</span>
          <span className="truncate text-[11.5px] text-ink-muted">
            → {r.dropoff_address || '-'}
          </span>
        </span>
      ),
      primary: true,
      cardLabel: t('rides.col_route_card', { defaultValue: 'Ruta' }),
    },
    {
      id: 'service_type',
      header: t('rides.col_vehicle', { defaultValue: 'Vehículo' }),
      cell: (r) => <span className="font-medium text-ink">{rideTypeLabel(t, r.service_type, r.ride_mode)}</span>,
      width: '140px',
    },
    {
      id: 'status',
      header: t('rides.col_status', { defaultValue: 'Estado' }),
      cell: (r) => {
        const cancelNote =
          r.status === 'canceled' ? rideCancelSummary(t, r.canceled_by_role, r.cancellation_reason, r) : null;
        return (
          <div className="flex flex-col gap-0.5">
            <StatusBadge domain="ride" status={r.status} />
            {cancelNote && (
              <span className="line-clamp-2 text-[11px] text-ink-subtle" title={cancelNote}>
                {cancelNote}
              </span>
            )}
          </div>
        );
      },
      width: '170px',
      sortKey: 'status',
    },
    {
      id: 'fare',
      header: t('rides.col_fare', { defaultValue: 'Tarifa' }),
      cell: (r) => {
        const { kind } = rideCharge(r);
        if (kind === 'charged' && r.final_fare_cup != null) {
          return (
            <span className="inline-flex items-baseline gap-1.5">
              <span className="font-medium text-ink">{formatCUP(r.final_fare_cup)}</span>
              {r.final_fare_cup !== r.estimated_fare_cup && (
                <span className="text-[10px] text-ink-subtle line-through">
                  {formatCUP(r.estimated_fare_cup)}
                </span>
              )}
            </span>
          );
        }
        const estimate = (
          <span className="text-ink-muted">
            {formatCUP(r.estimated_fare_cup)}{' '}
            <span className="text-[10px] text-ink-subtle">({t('rides.fare_estimated_suffix', { defaultValue: 'est.' })})</span>
          </span>
        );
        if (kind !== 'not_charged') return estimate;
        return (
          <span className="flex flex-col items-end">
            <span className="font-sans text-ink-muted">{t('rides.not_charged', { defaultValue: 'No se cobró nada' })}</span>
            {estimate}
          </span>
        );
      },
      align: 'right',
      mono: true,
      width: '160px',
      sortKey: 'estimated_fare_cup',
    },
    {
      id: 'distance',
      header: t('rides.col_distance', { defaultValue: 'Distancia' }),
      cell: (r) => {
        if (r.actual_distance_m != null) return `${(r.actual_distance_m / 1000).toFixed(1)} km`;
        if (r.estimated_distance_m != null && r.estimated_distance_m > 0)
          return (
            <span className="text-ink-muted">
              {(r.estimated_distance_m / 1000).toFixed(1)} km{' '}
              <span className="text-[10px] text-ink-subtle">({t('rides.fare_estimated_suffix', { defaultValue: 'est.' })})</span>
            </span>
          );
        return '—';
      },
      align: 'right',
      mono: true,
      hideBelow: 'lg',
      width: '120px',
    },
    {
      id: 'payment_method',
      header: t('rides.col_payment', { defaultValue: 'Pago' }),
      cell: (r) =>
        labelFor(t, PAYMENT_LABEL, r.payment_method),
      hideBelow: 'lg',
      width: '110px',
    },
    {
      id: 'created_at',
      header: t('rides.col_date', { defaultValue: 'Creado' }),
      cell: (r) => <span className="text-ink-muted">{formatAdminDate(r.created_at)}</span>,
      sortKey: 'created_at',
      hideBelow: 'lg',
      width: '170px',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* Page header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('rides.page_eyebrow', { defaultValue: 'Operación · viajes' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('rides.title', { defaultValue: 'Viajes' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('rides.page_description', { defaultValue: 'Todas las solicitudes de viaje, en cualquier estado, en toda Cuba.' })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedCity}
            onChange={(e) => {
              setSelectedCity(e.target.value);
              setPage(0);
            }}
            aria-label={t('rides.filter_by_city_aria', { defaultValue: 'Filtrar por ciudad' })}
            className="h-9 rounded-lg border border-line bg-surface px-3 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
          >
            <option value="">{t('rides.all_cities', { defaultValue: 'Todas las ciudades' })}</option>
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={sortedRides.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {t('rides.export_csv', { defaultValue: 'Exportar CSV' })}
          </button>
        </div>
      </div>

      <FilterBar<StatusFilter>
        tabs={STATUS_TABS}
        activeTab={statusFilter}
        onTabChange={(id) => {
          setStatusFilter(id);
          setPage(0);
        }}
        search={{
          value: filters.search,
          onChange: (v) => updateFilter('search', v),
          placeholder: t('rides.search_address_placeholder', { defaultValue: 'Buscar por dirección o código del viaje…' }),
        }}
        activeFilterCount={activeFilterCount - (filters.search ? 1 : 0)}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('filters.service_type', { defaultValue: 'Tipo de servicio' })}
            </span>
            <select
              value={filters.serviceType}
              onChange={(e) => updateFilter('serviceType', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('rides.type_all', { defaultValue: 'Todos' })}</option>
              <option value="triciclo_basico">{t('rides.type_triciclo', { defaultValue: 'Triciclo' })}</option>
              <option value="moto_standard">{t('rides.type_moto', { defaultValue: 'Moto' })}</option>
              <option value="moto_deportiva">{t('rides.type_moto_deportiva', { defaultValue: 'Moto Deportiva' })}</option>
              <option value="auto_standard">{t('rides.type_auto', { defaultValue: 'Auto' })}</option>
              <option value="auto_confort">{t('rides.type_auto_confort', { defaultValue: 'Confort' })}</option>
            </select>
          </label>
          {/* Replaces the old service_type='mensajeria' option, which matched
              zero rows: no ride is ever stored with that service_type. */}
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('filters.ride_mode', { defaultValue: 'Modo' })}
            </span>
            <select
              value={filters.rideMode}
              onChange={(e) => updateFilter('rideMode', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('rides.type_all', { defaultValue: 'Todos' })}</option>
              <option value="passenger">{t('rides.mode_passenger', { defaultValue: 'Pasajero' })}</option>
              <option value="cargo">{t('rides.mode_cargo', { defaultValue: 'Envío' })}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('filters.payment_method', { defaultValue: 'Método de pago' })}
            </span>
            <select
              value={filters.paymentMethod}
              onChange={(e) => updateFilter('paymentMethod', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('rides.type_all', { defaultValue: 'Todos' })}</option>
              <option value="cash">{t('rides.payment_cash', { defaultValue: 'Efectivo' })}</option>
              <option value="tricicoin">{t('rides.payment_tricicoin', { defaultValue: 'TriciCoin' })}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('rides.filter_desde', { defaultValue: 'Desde' })}
            </span>
            <input
              type="date"
              value={filters.dateFrom}
              onChange={(e) => updateFilter('dateFrom', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('rides.filter_hasta', { defaultValue: 'Hasta' })}
            </span>
            <input
              type="date"
              value={filters.dateTo}
              onChange={(e) => updateFilter('dateTo', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            />
          </label>
        </div>
        {activeFilterCount > 0 && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={clearFilters}
              className="text-[11.5px] font-medium text-ink-muted hover:text-ink"
            >
              {t('rides.clear_all', { defaultValue: 'Limpiar todo' })}
            </button>
          </div>
        )}
      </FilterBar>

      <DataTable<PanelRide>
        columns={columns}
        rows={sortedRides}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => {
          setError(null);
          void fetchRides();
        }}
        empty={
          activeFilterCount > 0 || statusFilter !== 'all'
            ? {
                icon: Search,
                title: t('rides.empty_filtered_title', { defaultValue: 'Sin viajes que coincidan' }),
                body: t('rides.empty_filtered_body', { defaultValue: 'Prueba limpiar los filtros o elegir otra pestaña.' }),
                action: {
                  label: t('rides.empty_filtered_action', { defaultValue: 'Limpiar filtros' }),
                  onClick: clearFilters,
                },
              }
            : {
                icon: Route,
                title: t('rides.empty_zero_title', { defaultValue: 'Cuba duerme tranquila' }),
                body: t('rides.empty_zero_body', { defaultValue: 'Aún no hay viajes registrados. Cuando lleguen, los verás aquí en tiempo real.' }),
              }
        }
        rowHref={(r) => `/rides/${r.id}`}
        rowActions={canOpenAssist ? [
          {
            label: t('ride_assist.assist_open', { defaultValue: 'Asistir' }),
            tone: 'primary',
            visible: (r) => canAssistRide(r.status),
            ariaLabel: (r) => t('rides.assist_row_aria', {
              code: r.id.slice(0, 8),
              defaultValue: 'Asistir el viaje #{{code}}',
            }),
            onClick: (r) => router.push(rideAssistHref(r.id)),
          },
        ] : undefined}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize, hasMore }}
        pageSizes={ADMIN_PAGE_SIZES}
        onPaginationChange={(next) => {
          setPage(next.page);
          setPageSize(next.pageSize);
        }}
      />
    </div>
  );
}
