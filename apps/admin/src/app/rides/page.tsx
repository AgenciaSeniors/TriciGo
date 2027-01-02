'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Route, Search } from 'lucide-react';
import { AppError, panelReadService, type PanelPageOptions, type PanelRide, type PanelRideFilters } from '@tricigo/api';
import type { PaymentMethod } from '@tricigo/types';
import { formatCUP, rideCharge } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { createBrowserClient } from '@/lib/supabase-server';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { StatusBadge } from '@/components/data/StatusBadge';
import { formatAdminDate } from '@/lib/formatDate';
import { PAYMENT_LABEL, SERVICE_TYPE_LABEL, labelFor, rideProvinceLabel, rideProvinceOptions } from '@/lib/labels';
import { getStatusLabel } from '@/lib/status-registry';
import { rideTypeLabel } from '@/lib/rideType';
import { rideCancelSummary } from '@/lib/rideCancel';
import { exportToCsv } from '@/lib/exportCsv';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { usePanelList, PANEL_PAGE_SIZES } from '@/hooks/usePanelList';
import { useUrlFilter } from '@/hooks/useUrlFilter';
import { canOpenPanelPath } from '@tricigo/utils/adminPanelAccess';
import { utcIsoToHavanaLocal } from '@tricigo/utils/date';
import { canAssistRide, rideAssistHref } from '@/lib/rideAssist';
import { usePanelRole } from '@/lib/panelRole';
import { TestChip } from '@/components/ui/TestChip';
import { useTestAccountsExcluded } from '@/components/ui/TestAccountsNote';
import { testMarkCsv } from '@/components/ui/TestChip';

const STATUS_IDS = ['searching', 'accepted', 'in_progress', 'completed', 'canceled', 'disputed'] as const;
type StatusFilter = 'all' | (typeof STATUS_IDS)[number];

const EMPTY_FILTERS = {
  // 'mensajeria' means every shipment: a delivery is stored with the chosen vehicle's slug and
  // ride_mode cargo, so the service builds ride_mode=cargo OR the legacy 'mensajeria' slug.
  serviceType: '',
  rideMode: undefined as 'cargo' | 'passenger' | undefined,
  paymentMethod: '',
  // Set instead of paymentMethod when the chosen option groups several stored methods (Tarjeta).
  paymentMethods: undefined as PaymentMethod[] | undefined,
  dateFrom: '',
  dateTo: '',
  search: '',
  // TG-143: 'hide' leaves out test accounts (the home links its business counts with it).
  tests: undefined as 'hide' | undefined,
  // TG-33: the province of the pickup, as its ISO code, or 'unknown' (00880).
  province: '',
};

/** One payment option per label: stripe and tropipay are both "Tarjeta". The value lists its methods. */
const PAYMENT_OPTIONS = Object.values(
  (Object.entries(PAYMENT_LABEL) as [PaymentMethod, (typeof PAYMENT_LABEL)[PaymentMethod]][]).reduce<
    Record<string, { methods: PaymentMethod[] }>
  >((groups, [method, label]) => {
    (groups[label.key] ??= { methods: [] }).methods.push(method);
    return groups;
  }, {}),
).map(({ methods }) => ({ value: methods.join(','), methods }));

/**
 * A completed ride whose real distance means an average above 180 km/h: worth a look (a GPS jump,
 * a trip left open). Only real values, never an estimate, never a zero duration.
 */
function suspectDistance(r: Pick<PanelRide, 'status' | 'actual_distance_m' | 'actual_duration_s'>): boolean {
  const meters = r.actual_distance_m;
  const seconds = r.actual_duration_s;
  return r.status === 'completed' && meters != null && seconds != null && Number.isFinite(meters)
    && Number.isFinite(seconds) && meters > 0 && seconds > 0 && meters * 3.6 > 180 * seconds;
}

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

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  // A text search with tests=hide needs 00784 (the marks on panel_ride_search) even with 00777 applied.
  const [searchTestFilterUnavailable, setSearchTestFilterUnavailable] = useState(false);
  const getRidesPage = useCallback(async (options: PanelPageOptions<PanelRideFilters>) => {
    try {
      const page = await panelReadService.getRidesPage(options);
      setSearchTestFilterUnavailable(false);
      return page;
    } catch (e) {
      if (e instanceof AppError && e.code === 'TEST_FILTER_UNAVAILABLE') setSearchTestFilterUnavailable(true);
      throw e;
    }
  }, []);
  const { filters: query, filter, rows: rides, loading, error, refresh, sort, setSort, pagination, paginate, limitedSearch } =
    usePanelList({ ...EMPTY_FILTERS, status: '', cityId: '' }, getRidesPage, panelReadService.getRidesTotal);
  const { status, cityId: selectedCity, ...advanced } = query;
  const statusFilter = (status || 'all') as StatusFilter;
  const filters = { ...advanced, search };

  useEffect(() => {
    if (search === debouncedSearch && debouncedSearch !== query.search) filter({ search: debouncedSearch });
  }, [search, debouncedSearch, query.search, filter]);

  const [cities, setCities] = useState<{ id: string; name: string }[]>([]);
  // The home links its counts here: ?status=searching, ?day=today&status=canceled.
  useUrlFilter('status', STATUS_IDS, status => filter({ status }));
  useUrlFilter('tests', ['hide'], tests => filter({ tests }));
  // Before 00777 the view has no test marks: the filter cannot run, and the page says so.
  const testAccountsExcluded = useTestAccountsExcluded();
  const testFilterUnavailable = query.tests === 'hide' && (testAccountsExcluded === false || searchTestFilterUnavailable);
  const [fullListHref, setFullListHref] = useState('/rides');
  useEffect(() => {
    if (!testFilterUnavailable) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('tests');
    const rest = params.toString();
    setFullListHref(rest ? `/rides?${rest}` : '/rides');
  }, [testFilterUnavailable]);
  useUrlFilter('day', ['today'], () => {
    const today = utcIsoToHavanaLocal(new Date().toISOString()).slice(0, 10);
    filter({ dateFrom: today, dateTo: today });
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

  const activeFilterCount = Object.values(filters).filter(Boolean).length + (selectedCity ? 1 : 0);

  function updateFilter(key: keyof AdvancedFilters, value: string) {
    if (key === 'search') setSearch(value);
    else if (key === 'serviceType') {
      // Mensajería already means every shipment: a ride mode beside it would contradict it.
      filter(value === 'mensajeria' ? { serviceType: value, rideMode: undefined } : { serviceType: value });
    } else if (key === 'rideMode') {
      const rideMode = value === 'cargo' || value === 'passenger' ? value : undefined;
      filter(rideMode && advanced.serviceType === 'mensajeria' ? { rideMode, serviceType: '' } : { rideMode });
    } else if (key === 'paymentMethod') {
      const option = PAYMENT_OPTIONS.find((o) => o.value === value);
      if (!option) filter({ paymentMethod: '', paymentMethods: undefined });
      else if (option.methods.length > 1) filter({ paymentMethod: '', paymentMethods: option.methods });
      else filter({ paymentMethod: option.methods[0], paymentMethods: undefined });
    } else filter({ [key]: value });
  }

  function clearFilters() {
    setSearch('');
    filter({ ...EMPTY_FILTERS, status: '', cityId: '' });
  }

  const handleExportCsv = useCallback(() => {
    exportToCsv(
      rides.map((r) => ({
        ...r,
        status: getStatusLabel('ride', r.status, t),
        service_type: rideTypeLabel(t, r.service_type, r.ride_mode),
        payment_method: labelFor(t, PAYMENT_LABEL, r.payment_method),
        canceled_by_summary:
          r.status === 'canceled' ? rideCancelSummary(t, r.canceled_by_role, r.cancellation_reason, r) : '',
        province: rideProvinceLabel(t, r.pickup_province),
        test_mark: testMarkCsv(t, r.customer_is_test, r.driver_is_test),
      })) as unknown as Record<string, unknown>[],
      [
        { key: 'pickup_address', label: t('rides.csv_col_origin', { defaultValue: 'Origen' }) },
        { key: 'dropoff_address', label: t('rides.csv_col_destination', { defaultValue: 'Destino' }) },
        { key: 'province', label: t('rides.csv_col_province', { defaultValue: 'Provincia de recogida' }) },
        { key: 'service_type', label: t('rides.col_vehicle', { defaultValue: 'Vehículo' }) },
        { key: 'status', label: t('rides.csv_col_status', { defaultValue: 'Estado' }) },
        { key: 'estimated_fare_cup', label: t('rides.csv_col_estimated_fare', { defaultValue: 'Tarifa estimada (CUP)' }) },
        { key: 'final_fare_cup', label: t('rides.csv_col_final_fare', { defaultValue: 'Tarifa final (CUP)' }) },
        { key: 'estimated_distance_m', label: t('rides.csv_col_estimated_distance', { defaultValue: 'Distancia estimada (m)' }) },
        { key: 'actual_distance_m', label: t('rides.csv_col_actual_distance', { defaultValue: 'Distancia real (m)' }) },
        { key: 'payment_method', label: t('rides.csv_col_payment_method', { defaultValue: 'Método de pago' }) },
        { key: 'created_at', label: t('rides.csv_col_created', { defaultValue: 'Creado' }) },
        { key: 'canceled_by_summary', label: t('panel_view.csv_canceled_by', { defaultValue: 'Canceló' }) },
        { key: 'test_mark', label: t('test_accounts.csv_column') },
      ],
      'rides',
    );
  }, [rides, t]);

  const columns: DataColumn<PanelRide>[] = [
    {
      id: 'pickup_address',
      header: t('rides.col_route', { defaultValue: 'Ruta' }),
      truncate: { maxWidth: '15rem', text: (r) => [r.pickup_address, r.dropoff_address].filter(Boolean).join(' → ') },
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-ink">{r.pickup_address || '-'}</span>
            {(r.customer_is_test === true || r.driver_is_test === true) && <TestChip />}
          </span>
          <span className="truncate text-11.5 text-ink-muted">
            → {r.dropoff_address || '-'}
          </span>
          {/* Between md and lg the table hides the distance column: the warning shows here instead. */}
          {suspectDistance(r) && (
            <span className="hidden md:block lg:hidden" data-testid="distance-warning-route">
              <DistanceWarning warning={t('rides.distance_warning')} reason={t('rides.distance_reason')} />
            </span>
          )}
        </span>
      ),
      primary: true,
      cardLabel: t('rides.col_route_card', { defaultValue: 'Ruta' }),
    },
    {
      id: 'pickup_province',
      header: t('rides.col_province', { defaultValue: 'Provincia' }),
      cell: (r) => <span className="text-ink-muted">{rideProvinceLabel(t, r.pickup_province)}</span>,
      hideBelow: 'lg',
      width: '130px',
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
              <span className="line-clamp-2 text-11 text-ink-subtle" title={cancelNote}>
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
                <span className="text-10 text-ink-subtle line-through">
                  {formatCUP(r.estimated_fare_cup)}
                </span>
              )}
            </span>
          );
        }
        const estimate = (
          <span className="text-ink-muted">
            {formatCUP(r.estimated_fare_cup)}{' '}
            <span className="text-10 text-ink-subtle">({t('rides.fare_estimated_suffix', { defaultValue: 'est.' })})</span>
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
      sortHint: t('rides.sort_estimated_fare'),
    },
    {
      id: 'distance',
      header: t('rides.col_distance', { defaultValue: 'Distancia' }),
      cell: (r) => {
        if (r.actual_distance_m != null) {
          const km = `${(r.actual_distance_m / 1000).toFixed(1)} km`;
          if (!suspectDistance(r)) return km;
          return (
            <span className="flex flex-col items-end" data-testid="distance-warning">
              <span>{km}</span>
              <DistanceWarning warning={t('rides.distance_warning')} reason={t('rides.distance_reason')} />
            </span>
          );
        }
        if (r.estimated_distance_m != null && r.estimated_distance_m > 0)
          return (
            <span className="text-ink-muted">
              {(r.estimated_distance_m / 1000).toFixed(1)} km{' '}
              <span className="text-10 text-ink-subtle">({t('rides.fare_estimated_suffix', { defaultValue: 'est.' })})</span>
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
          <p className="font-mono text-10 font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('rides.page_eyebrow', { defaultValue: 'Operación · viajes' })}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('rides.title', { defaultValue: 'Viajes' })}
          </h1>
          <p className="mt-0.5 text-12.5 text-ink-muted">
            {t('rides.page_description', { defaultValue: 'Todas las solicitudes de viaje, en cualquier estado, en toda Cuba.' })}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <select
            value={query.province}
            onChange={(e) => updateFilter('province', e.target.value)}
            aria-label={t('rides.filter_by_province_aria', { defaultValue: 'Filtrar por provincia de recogida' })}
            className="h-9 max-w-full rounded-lg border border-line bg-surface px-3 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
          >
            <option value="">{t('rides.all_provinces', { defaultValue: 'Todas las provincias' })}</option>
            {rideProvinceOptions(t).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <select
            value={selectedCity}
            onChange={(e) => {
              filter({ cityId: e.target.value });
            }}
            aria-label={t('rides.filter_by_city_aria', { defaultValue: 'Filtrar por ciudad' })}
            className="h-9 rounded-lg border border-line bg-surface px-3 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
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
            disabled={rides.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-12.5 font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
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
          filter({ status: id === 'all' ? '' : id });
        }}
        search={{
          value: filters.search,
          onChange: (v) => updateFilter('search', v),
          placeholder: t('rides.search_address_placeholder'),
        }}
        activeFilterCount={activeFilterCount - (filters.search ? 1 : 0)}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">
              {t('filters.service_type', { defaultValue: 'Tipo de servicio' })}
            </span>
            <select
              value={filters.serviceType}
              onChange={(e) => updateFilter('serviceType', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('rides.type_all', { defaultValue: 'Todos' })}</option>
              {Object.keys(SERVICE_TYPE_LABEL).map((slug) => (
                <option key={slug} value={slug}>{labelFor(t, SERVICE_TYPE_LABEL, slug)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">
              {t('filters.ride_mode', { defaultValue: 'Modo' })}
            </span>
            <select
              value={filters.rideMode ?? ''}
              onChange={(e) => updateFilter('rideMode', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('rides.type_all', { defaultValue: 'Todos' })}</option>
              <option value="passenger">{t('rides.mode_passenger', { defaultValue: 'Pasajero' })}</option>
              <option value="cargo">{t('rides.mode_cargo', { defaultValue: 'Envío' })}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">
              {t('filters.payment_method', { defaultValue: 'Método de pago' })}
            </span>
            <select
              value={filters.paymentMethods?.join(',') ?? filters.paymentMethod}
              onChange={(e) => updateFilter('paymentMethod', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('rides.type_all', { defaultValue: 'Todos' })}</option>
              {PAYMENT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{labelFor(t, PAYMENT_LABEL, o.methods[0])}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">
              {t('test_accounts.filter_label')}
            </span>
            <select
              value={query.tests ?? ''}
              onChange={(e) => filter({ tests: e.target.value === 'hide' ? 'hide' : undefined })}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('test_accounts.filter_show')}</option>
              <option value="hide">{t('test_accounts.filter_hide')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">
              {t('rides.filter_desde', { defaultValue: 'Desde' })}
            </span>
            <input
              type="date"
              value={filters.dateFrom}
              onChange={(e) => updateFilter('dateFrom', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">
              {t('rides.filter_hasta', { defaultValue: 'Hasta' })}
            </span>
            <input
              type="date"
              value={filters.dateTo}
              onChange={(e) => updateFilter('dateTo', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
            />
          </label>
        </div>
        {activeFilterCount > 0 && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={clearFilters}
              className="text-11.5 font-medium text-ink-muted hover:text-ink"
            >
              {t('rides.clear_all', { defaultValue: 'Limpiar todo' })}
            </button>
          </div>
        )}
      </FilterBar>

      {limitedSearch && (
        <p role="status" className="rounded-lg border border-line bg-surface-sunken px-3 py-2 text-12.5 text-ink-muted">
          {t('rides.search_limited')}
        </p>
      )}

      {testFilterUnavailable ? (
        <div role="status" data-testid="test-filter-unavailable" className="rounded-xl border border-line bg-surface p-5 text-13 text-ink">
          <p>{t('test_accounts.filter_unavailable')}</p>
          <a href={fullListHref} className="mt-2 inline-block font-medium text-primary-700 underline dark:text-primary-400">
            {t('test_accounts.filter_unavailable_link')}
          </a>
        </div>
      ) : (
      <DataTable<PanelRide>
        columns={columns}
        rows={rides}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={refresh}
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
        pagination={pagination}
        pageSizes={PANEL_PAGE_SIZES}
        onPaginationChange={paginate}
      />
      )}
    </div>
  );
}

/** The visible warning beside a suspect distance, with its reason in words (not only in a tooltip). */
function DistanceWarning({ warning, reason }: { warning: string; reason: string }) {
  return (
    <span className="mt-0.5 inline-flex flex-col items-end text-right font-sans text-10.5 text-amber-800 dark:text-amber-400">
      <span className="font-semibold">⚠ {warning}</span>
      <span className="text-ink-muted">{reason}</span>
    </span>
  );
}
