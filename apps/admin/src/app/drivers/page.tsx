'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  panelReadService,
  type DriverConnectionFilter,
  type DriverRegisteredFilter,
  type DriverTripsFilter,
  type PanelDriverFilters,
  type PanelDriverListItem,
} from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { DriverStatus } from '@tricigo/types';
import { CUBA_PROVINCES } from '@tricigo/utils';
import { personLabel } from '@/components/data/PersonCell';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { PANEL_PAGE_SIZES, usePanelList, usePanelAnswer } from '@/hooks/usePanelList';
import { DataTablePagination } from '@/components/data/DataTablePagination';
import { ListEmptyState } from '@/components/data/ListEmptyState';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { exportToCsv } from '@/lib/exportCsv';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useUrlFilter } from '@/hooks/useUrlFilter';
import { TestChip } from '@/components/ui/TestChip';
import { useTestAccountsExcluded } from '@/components/ui/TestAccountsNote';
import {
  Search,
  Download,
  ChevronRight,
  Star,
  Car,
  Bike,
  Package,
  X,
  Users,
  AlertTriangle,
  SlidersHorizontal,
} from 'lucide-react';
import { VEHICLE_TYPE_LABEL, labelFor } from '@/lib/labels';
import { CargoOnlyBadge } from '@/components/ui/CargoOnlyBadge';

const STATUS_IDS: readonly DriverStatus[] = ['pending_verification', 'under_review', 'approved', 'rejected', 'suspended'];
const CONNECTION_IDS: readonly DriverConnectionFilter[] = ['online', 'active_7d', 'inactive_7d'];

// ─── Status visual tokens ────────────────────────────────────
// Text and initials pass AA on the card, on a hovered row and in both themes.
const STATUS_STYLES: Record<DriverStatus, { dot: string; text: string; avatar: string }> = {
  pending_verification: { dot: 'bg-yellow-500', text: 'text-amber-800 dark:text-amber-400', avatar: 'bg-amber-500/15' },
  under_review:         { dot: 'bg-blue-500',   text: 'text-blue-700 dark:text-blue-400',   avatar: 'bg-blue-500/15' },
  approved:             { dot: 'bg-green-500',  text: 'text-green-800 dark:text-green-400', avatar: 'bg-green-500/15' },
  rejected:             { dot: 'bg-red-500',    text: 'text-red-700 dark:text-red-400',     avatar: 'bg-red-500/15' },
  suspended:            { dot: 'bg-orange-500', text: 'text-orange-800 dark:text-orange-400', avatar: 'bg-orange-500/15' },
};

// Phones: as wide as the column and 44 px high.
const SELECT =
  'h-11 w-full min-w-0 rounded-md border border-line bg-surface px-3 text-sm text-ink hover:border-line-strong focus:outline-none focus:ring-2 focus:ring-primary-500 md:h-9 md:w-auto';

const STATUS_LABEL_KEYS: Record<DriverStatus, string> = {
  pending_verification: 'drivers.status_pending',
  under_review: 'drivers.status_in_review',
  approved: 'drivers.status_approved',
  rejected: 'drivers.status_rejected',
  suspended: 'drivers.status_suspended',
};

// ─── Small helpers ───────────────────────────────────────────
function getInitials(name?: string | null): string {
  if (!name) return '?';
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('');
}

function vehicleIcon(type?: string) {
  switch (type) {
    case 'auto': return Car;
    case 'moto': case 'triciclo': case 'bicicleta': return Bike;
    default: return Package;
  }
}

function formatRelative(iso: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const d = Math.floor(diff / 86_400_000);
  if (d < 1) return t('drivers.relative_today', { defaultValue: 'hoy' });
  if (d === 1) return t('drivers.relative_yesterday', { defaultValue: 'ayer' });
  if (d < 7) return t('drivers.relative_days', { count: d, defaultValue: 'hace {{count}} días' });
  if (d < 30) return t('drivers.relative_weeks', { count: Math.floor(d / 7), defaultValue: 'hace {{count}} sem' });
  if (d < 365) return t('drivers.relative_months', { count: Math.floor(d / 30), defaultValue: 'hace {{count}} mes' });
  return t('drivers.relative_years', { count: Math.floor(d / 365), defaultValue: 'hace {{count}} año' });
}

export default function DriversPage() {
  const { t } = useTranslation('admin');

  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search, 300);
  const { filters, filter, rows: drivers, loading, error, failed, refresh, dismissError, sort, setSort, pagination, paginate, now } =
    usePanelList<PanelDriverFilters, PanelDriverListItem>({}, panelReadService.getDriversPage, panelReadService.getDriversTotal);
  const { status: statusFilter = 'all', ratingMin = '', vehicleType = '', province = '',
    connection = '', trips = '', registered = '', tests = '', cargoOnly = false } = filters;
  useUrlFilter('status', STATUS_IDS, status => filter({ status }));
  // TG-143: the home links "online" with tests=hide. Before 00777 that filter cannot run.
  useUrlFilter('tests', ['hide'], tests => filter({ tests }));
  const testAccountsExcluded = useTestAccountsExcluded();
  const testFilterUnavailable = tests === 'hide' && testAccountsExcluded === false;
  const [fullListHref, setFullListHref] = useState('/drivers');
  useEffect(() => {
    if (!testFilterUnavailable) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('tests');
    const rest = params.toString();
    setFullListHref(rest ? `/drivers?${rest}` : '/drivers');
  }, [testFilterUnavailable]);
  useUrlFilter('connection', CONNECTION_IDS, connection => filter({ connection }));
  useEffect(() => {
    if (debounced === search && debounced !== (filters.search ?? '')) filter({ search: debounced });
  }, [filter, debounced, search, filters.search]);
  // Of all the approved drivers, not of this page. Null: not readable, so neither it nor the filter shows.
  const [cargoOnlyTotal, setCargoOnlyTotal] = useState<number | null>(null);
  useEffect(() => {
    panelReadService.countCargoOnlyDrivers().then(setCargoOnlyTotal).catch(() => {});
  }, []);

  const activeFilters = [
    statusFilter !== 'all', ratingMin, vehicleType, province, connection, trips, registered, tests, cargoOnly,
  ].filter(Boolean).length;
  const hasFilters = activeFilters > 0 || Boolean(search.trim());
  // On a phone the nine filters wait behind a button: open, they pushed the list off the screen.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const sortKey = sort?.columnId ?? null;
  const sortDirection = sort?.direction ?? 'desc';
  function toggleSort(columnId: string) {
    setSort({ columnId, direction: sortKey === columnId && sortDirection === 'asc' ? 'desc' : 'asc' });
  }

  const pendingCount = usePanelAnswer(useCallback((signal: AbortSignal) =>
    panelReadService.getDriversTotal(filters, signal, now, 'pending'), [filters, now]));
  const onlineCount = usePanelAnswer(useCallback((signal: AbortSignal) =>
    panelReadService.getDriversTotal(filters, signal, now, 'online'), [filters, now]));

  // «No disponible» is for a total nobody could read, not for one still on its way.
  const total = (count: number | null | undefined) => (count === undefined ? '…' : count ?? t('pagination.total_unavailable'));

  function clearFilters() {
    setSearch('');
    filter({ status: 'all', search: '', ratingMin: undefined, vehicleType: '', province: '',
      connection: undefined, trips: undefined, registered: undefined, tests: undefined, cargoOnly: undefined });
  }

  const handleExport = useCallback(() => {
    exportToCsv(
      drivers.map((d) => ({
        ...d,
        name: d.users?.full_name ?? '',
        phone: d.users?.phone ?? '',
        vehicle: d.vehicles?.[0] ? `${labelFor(t, VEHICLE_TYPE_LABEL, d.vehicles[0].type)}${d.vehicles[0].plate_number ? ` · ${d.vehicles[0].plate_number}` : ''}` : '',
        work: d.cargo_only ? t('drivers.cargo_only') : '',
        status: t(STATUS_LABEL_KEYS[d.status]),
      })) as unknown as Record<string, unknown>[],
      [
        { key: 'name', label: t('drivers.col_name') },
        { key: 'phone', label: t('drivers.col_phone') },
        { key: 'vehicle', label: t('drivers.col_vehicle') },
        { key: 'work', label: t('drivers.cargo_only') },
        { key: 'status', label: t('drivers.col_status') },
        { key: 'rating_avg', label: t('drivers.col_rating') },
        { key: 'created_at', label: t('drivers.col_registered') },
      ],
      'drivers',
    );
  }, [drivers, t]);

  // TG-143: the same notice in the desktop table and the mobile list (a test sees one of them per
  // viewport, and jsdom renders both).
  const filterUnavailableNotice = (
    <div role="status" data-testid="test-filter-unavailable" className="flex flex-col items-center gap-2 text-center text-sm text-ink">
      <p>{t('test_accounts.filter_unavailable')}</p>
      <a href={fullListHref} className="font-medium text-primary-700 underline dark:text-primary-400">
        {t('test_accounts.filter_unavailable_link')}
      </a>
    </div>
  );

  // Shown in the table and in the phone list, like the notice above.
  const emptyList = (
    <ListEmptyState
      empty={{ icon: Users, title: t('drivers.no_drivers', { defaultValue: 'No hay conductores' }) }}
      filtered={hasFilters}
      onClearFilters={clearFilters}
      pagination={pagination}
      onPaginationChange={paginate}
    />
  );

  // ─── Render ────────────────────────────────────────────────
  return (
    <div>
      {error && !testFilterUnavailable && (
        <AdminErrorBanner
          message={error}
          onRetry={refresh}
          onDismiss={dismissError}
        />
      )}

      {/* ─── Page header ────────────────────────────────────── */}
      <header className="mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_14rem] [overflow-wrap:anywhere]">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {t('drivers.title', { defaultValue: 'Conductores' })}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {failed ? t('pagination.total_unavailable') : loading ? '…' : drivers.length} {t('drivers.in_page', { defaultValue: 'en esta página' })}
            {' · '}
            <span className="text-amber-800 dark:text-amber-400">{total(pendingCount)} {t('drivers.pending_label', { defaultValue: 'por aprobar' })}</span>
            {' · '}
            <span className="text-green-800 dark:text-green-400">{total(onlineCount)} {t('drivers.online_label', { defaultValue: 'en línea' })}</span>
            {cargoOnlyTotal !== null && <>{' · '}{t('drivers.cargo_only_total', { total: cargoOnlyTotal })}</>}
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={drivers.length === 0}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line bg-surface-elevated px-3 text-sm font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-30 lg:min-h-9"
        >
          <Download size={14} className="shrink-0" aria-hidden="true" />
          {t('common.export_csv', { defaultValue: 'Exportar CSV' })}
        </button>
      </header>

      {/* ─── Unified filter bar ─────────────────────────────── */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_100%] md:min-w-[200px] md:flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle pointer-events-none" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); }}
            placeholder={t('filters.search_driver_placeholder', { defaultValue: 'Buscar por nombre, teléfono o matrícula...' })}
            aria-label={t('filters.search_driver_placeholder', { defaultValue: 'Buscar por nombre, teléfono o matrícula...' })}
            className="w-full h-11 md:h-9 pl-9 pr-3 rounded-md border border-line bg-surface text-sm text-ink placeholder:text-ink-subtle focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
          />
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen}
          aria-controls="driver-filters"
          className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium transition-colors md:hidden ${
            activeFilters > 0
              ? 'border-primary-500/40 bg-primary-500/10 text-primary-700 dark:text-primary-400'
              : 'border-line bg-surface text-ink'
          }`}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          {t('common.filters')}
          {activeFilters > 0 && (
            <span className="rounded-full bg-primary-700 px-1.5 py-0.5 font-mono text-[0.625rem] font-semibold text-white">{activeFilters}</span>
          )}
        </button>

        <div
          id="driver-filters"
          className={`w-full gap-2 md:contents ${filtersOpen ? 'grid min-[480px]:grid-cols-2' : 'hidden'}`}
        >
        <select
          value={statusFilter}
          onChange={(e) => { filter({ status: e.target.value }); }}
          aria-label={t('filters.status')}
          className={SELECT}
        >
          <option value="all">{t('drivers.filter_all', { defaultValue: 'Todos los estados' })}</option>
          <option value="pending_verification">{t('drivers.status_pending', { defaultValue: 'Registro sin terminar' })}</option>
          <option value="under_review">{t('drivers.status_in_review', { defaultValue: 'En revisión' })}</option>
          <option value="approved">{t('drivers.status_approved', { defaultValue: 'Aprobado' })}</option>
          <option value="rejected">{t('drivers.status_rejected', { defaultValue: 'Rechazado' })}</option>
          <option value="suspended">{t('drivers.status_suspended', { defaultValue: 'Suspendido' })}</option>
        </select>

        <select
          value={vehicleType}
          onChange={(e) => { filter({ vehicleType: e.target.value }); }}
          aria-label={t('filters.vehicle_type')}
          className={SELECT}
        >
          <option value="">{t('filters.all_vehicles', { defaultValue: 'Todos los vehículos' })}</option>
          <option value="triciclo">{t('drivers.type_triciclo', { defaultValue: 'Triciclo' })}</option>
          <option value="moto">{t('drivers.type_moto', { defaultValue: 'Moto' })}</option>
          <option value="auto">{t('drivers.type_auto', { defaultValue: 'Auto' })}</option>
          <option value="confort">{t('drivers.type_confort', { defaultValue: 'Confort' })}</option>
          <option value="bicicleta">{t('drivers.type_bicicleta')}</option>
        </select>

        {cargoOnlyTotal !== null && (
          <select
            value={cargoOnly ? 'cargo_only' : ''}
            onChange={(e) => { filter({ cargoOnly: e.target.value === 'cargo_only' || undefined }); }}
            aria-label={t('drivers.filter_work_aria')}
            className={SELECT}
          >
            <option value="">{t('drivers.filter_any_work')}</option>
            <option value="cargo_only">{t('drivers.cargo_only')}</option>
          </select>
        )}

        <select
          value={province}
          onChange={(e) => { filter({ province: e.target.value }); }}
          aria-label={t('drivers.filter_province_aria', { defaultValue: 'Provincia' })}
          className={SELECT}
        >
          <option value="">{t('drivers.filter_all_provinces', { defaultValue: 'Todas las provincias' })}</option>
          {CUBA_PROVINCES.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>

        <select
          value={connection}
          onChange={(e) => { filter({ connection: e.target.value as DriverConnectionFilter || undefined }); }}
          aria-label={t('drivers.filter_connection_aria', { defaultValue: 'Conexión' })}
          className={SELECT}
        >
          <option value="">{t('drivers.filter_any_connection', { defaultValue: 'Cualquier conexión' })}</option>
          <option value="online">{t('drivers.filter_online', { defaultValue: 'En línea ahora' })}</option>
          <option value="active_7d">{t('drivers.filter_active_7d', { defaultValue: 'Conectado en los últimos 7 días' })}</option>
          <option value="inactive_7d">{t('drivers.filter_inactive_7d', { defaultValue: 'Sin conectarse hace más de 7 días' })}</option>
        </select>

        <select
          value={trips}
          onChange={(e) => { filter({ trips: e.target.value as DriverTripsFilter || undefined }); }}
          aria-label={t('drivers.filter_trips_aria', { defaultValue: 'Viajes hechos' })}
          className={SELECT}
        >
          <option value="">{t('drivers.filter_any_trips', { defaultValue: 'Con o sin viajes' })}</option>
          <option value="none">{t('drivers.filter_no_trips', { defaultValue: 'Sin ningún viaje' })}</option>
          <option value="some">{t('drivers.filter_some_trips', { defaultValue: 'Con al menos un viaje' })}</option>
        </select>

        <select
          value={registered}
          onChange={(e) => { filter({ registered: e.target.value as DriverRegisteredFilter || undefined }); }}
          aria-label={t('drivers.filter_registered_aria', { defaultValue: 'Fecha de registro' })}
          className={SELECT}
        >
          <option value="">{t('drivers.filter_any_registered', { defaultValue: 'Registrados cuando sea' })}</option>
          <option value="last_7d">{t('drivers.filter_registered_7d', { defaultValue: 'Registrados en los últimos 7 días' })}</option>
          <option value="last_30d">{t('drivers.filter_registered_30d', { defaultValue: 'Registrados en los últimos 30 días' })}</option>
        </select>

        <select
          value={tests}
          onChange={(e) => { filter({ tests: e.target.value === 'hide' ? 'hide' : undefined }); }}
          aria-label={t('test_accounts.filter_label')}
          className={SELECT}
        >
          <option value="">{t('test_accounts.filter_show')}</option>
          <option value="hide">{t('test_accounts.filter_hide')}</option>
        </select>

        <select
          value={typeof ratingMin === 'number' ? ratingMin.toFixed(1) : ''}
          onChange={(e) => { filter({ ratingMin: Number(e.target.value) || undefined }); }}
          aria-label={t('filters.rating_min')}
          className={SELECT}
        >
          <option value="">{t('filters.any_rating', { defaultValue: 'Cualquier calificación' })}</option>
          <option value="3.0">3.0+</option>
          <option value="4.0">4.0+</option>
          <option value="4.5">4.5+</option>
        </select>
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex min-h-11 items-center gap-1 rounded-md px-3 text-sm text-ink-muted transition-colors hover:text-ink md:min-h-9"
          >
            <X size={14} aria-hidden="true" />
            {t('filters.clear_all', { defaultValue: 'Limpiar' })}
          </button>
        )}
      </div>

      {/* ─── Desktop table ──────────────────────────────────── */}
      <div className="hidden md:block bg-surface-elevated rounded-xl border border-line overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full" aria-label={t('drivers.title')}>
            <thead>
              <tr className="border-b border-line bg-surface-sunken/50">
                <td className="w-14"></td>
                <th scope="col" className="text-left px-4 py-3 text-xs font-medium text-ink-muted uppercase tracking-wider">
                  {t('drivers.col_name', { defaultValue: 'Conductor' })}
                </th>
                <th scope="col" className="text-left px-4 py-3 text-xs font-medium text-ink-muted uppercase tracking-wider">
                  {t('drivers.col_vehicle', { defaultValue: 'Vehículo' })}
                </th>
                <SortableHeader
                  label={t('drivers.col_status', { defaultValue: 'Estado' })}
                  sortKey="status"
                  currentSortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={toggleSort}
                  className="text-left px-4 py-3 text-xs font-medium text-ink-muted uppercase tracking-wider"
                />
                <SortableHeader
                  label={t('drivers.col_rating', { defaultValue: 'Calificación' })}
                  sortKey="rating_avg"
                  currentSortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={toggleSort}
                  className="text-left px-4 py-3 text-xs font-medium text-ink-muted uppercase tracking-wider"
                />
                <SortableHeader
                  label={t('drivers.col_registered', { defaultValue: 'Registrado' })}
                  sortKey="created_at"
                  currentSortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={toggleSort}
                  className="text-left px-4 py-3 text-xs font-medium text-ink-muted uppercase tracking-wider"
                />
                <td className="w-10"></td>
              </tr>
            </thead>
            <tbody>
              {testFilterUnavailable ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10">{filterUnavailableNotice}</td>
                </tr>
              ) : loading ? (
                <tr><td colSpan={7} className="px-0 py-0"><AdminTableSkeleton rows={5} columns={7} /></td></tr>
              ) : failed ? (
                <tr>
                  <td colSpan={7} className="px-4 py-16">
                    <div className="flex flex-col items-center text-center gap-2">
                      <AlertTriangle size={28} className="text-ink-subtle" aria-hidden="true" />
                      <p className="text-sm font-medium text-ink">{t('drivers.load_error')}</p>
                      {!error && (
                        <button type="button" onClick={refresh} className="mt-1 min-h-9 text-sm font-medium text-primary-700 underline dark:text-primary-400">
                          {t('common.retry')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : drivers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6">{emptyList}</td>
                </tr>
              ) : (
                drivers.map((driver) => {
                  const vehicle = driver.vehicles?.[0];
                  const VIcon = vehicleIcon(vehicle?.type);
                  const status = STATUS_STYLES[driver.status] ?? STATUS_STYLES.pending_verification;
                  const name = personLabel(driver.id, driver.users);
                  return (
                    <tr
                      key={driver.id}
                      className="group relative h-14 border-b border-line last:border-0 hover:bg-surface-sunken cursor-pointer transition-colors border-l-2 border-l-transparent hover:border-l-primary-500"
                    >
                      <td className="pl-4">
                        <div aria-hidden="true" className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold ${status.avatar} ${status.text}`}>
                          {getInitials(name)}
                        </div>
                      </td>
                      <td className="px-4">
                        <Link
                          href={`/drivers/${driver.id}`}
                          className="text-sm font-medium leading-tight text-ink after:absolute after:inset-0 group-hover:underline"
                        >
                          {name}
                        </Link>
                        {driver.is_test === true && <span className="relative ml-2 align-middle"><TestChip /></span>}
                        {driver.users?.full_name?.trim() && (
                          <div className="mt-0.5 text-xs text-ink-muted">{driver.users.phone || '—'}</div>
                        )}
                      </td>
                      <td className="px-4">
                        {vehicle ? (
                          <div className="flex items-center gap-2">
                            <VIcon size={16} className="shrink-0 text-ink-subtle" aria-hidden="true" />
                            <div>
                              <div className="text-sm text-ink-muted">{labelFor(t, VEHICLE_TYPE_LABEL, vehicle.type)}</div>
                              <div className="text-xs text-ink-muted">{vehicle.plate_number}</div>
                              {driver.cargo_only && <CargoOnlyBadge />}
                            </div>
                          </div>
                        ) : (
                          <span className="text-sm text-ink-subtle">—</span>
                        )}
                      </td>
                      <td className="px-4">
                        <div className="mr-2 inline-flex items-center gap-2">
                          <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} />
                          <span className={`text-sm ${status.text}`}>{t(STATUS_LABEL_KEYS[driver.status])}</span>
                        </div>
                        {driver.is_on_break && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.625rem] font-medium bg-amber-500/10 text-amber-800 dark:text-amber-400">
                            {t('drivers.on_break', { defaultValue: 'En descanso' })}
                          </span>
                        )}
                      </td>
                      <td className="px-4">
                        {(driver.rating_avg ?? 0) > 0 ? (
                          <div className="inline-flex items-center gap-1">
                            <Star size={13} className="text-amber-500 fill-amber-500" aria-hidden="true" />
                            <span className="text-sm text-ink-muted tabular-nums">
                              {Number(driver.rating_avg).toFixed(1)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-sm text-ink-subtle">—</span>
                        )}
                      </td>
                      <td className="px-4 text-sm text-ink-muted tabular-nums">
                        {formatRelative(driver.created_at, t)}
                      </td>
                      <td className="pr-4">
                        <ChevronRight size={16} className="text-ink-subtle group-hover:text-ink-muted transition-colors" aria-hidden="true" />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ─── Mobile card list ───────────────────────────────── */}
      <div className="md:hidden space-y-2" data-testid="drivers-mobile-list">
        {testFilterUnavailable ? (
          <div className="bg-surface-elevated rounded-xl border border-line p-6">{filterUnavailableNotice}</div>
        ) : loading ? (
          <div className="bg-surface-elevated rounded-xl border border-line p-4">
            <AdminTableSkeleton rows={5} columns={1} />
          </div>
        ) : failed ? (
          <div className="bg-surface-elevated rounded-xl border border-line p-8 text-center">
            <AlertTriangle size={28} className="text-ink-subtle mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-ink">{t('drivers.load_error')}</p>
            {!error && (
              <button type="button" onClick={refresh} className="mt-2 min-h-11 text-sm font-medium text-primary-700 underline dark:text-primary-400">
                {t('common.retry')}
              </button>
            )}
          </div>
        ) : drivers.length === 0 ? (
          <div className="bg-surface-elevated rounded-xl border border-line px-4">{emptyList}</div>
        ) : (
          drivers.map((driver) => {
            const vehicle = driver.vehicles?.[0];
            const status = STATUS_STYLES[driver.status] ?? STATUS_STYLES.pending_verification;
            const name = personLabel(driver.id, driver.users);
            return (
              <Link
                key={driver.id}
                href={`/drivers/${driver.id}`}
                className="w-full text-left bg-surface-elevated rounded-xl border border-line p-[12px] flex items-center gap-[12px] hover:bg-surface-sunken transition-colors active:scale-[0.99]"
              >
                <div aria-hidden="true" className={`flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[14px] font-semibold ${status.avatar} ${status.text}`}>
                  {getInitials(name)}
                </div>
                <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                    <span className="min-w-0 font-medium text-sm text-ink">{name}</span>
                    {driver.is_test === true && <TestChip />}
                  </div>
                  <div className="text-xs text-ink-muted mt-0.5">
                    {[driver.users?.full_name?.trim() && driver.users.phone, vehicle?.plate_number].filter(Boolean).join(' · ')}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.dot}`} />
                      <span className={`text-xs ${status.text}`}>{t(STATUS_LABEL_KEYS[driver.status])}</span>
                    </span>
                    {driver.cargo_only && <CargoOnlyBadge />}
                    {driver.is_on_break && (
                      <span className="inline-flex items-center rounded bg-amber-500/10 px-1.5 py-0.5 text-[0.625rem] font-medium text-amber-800 dark:text-amber-400">
                        {t('drivers.on_break', { defaultValue: 'En descanso' })}
                      </span>
                    )}
                  </div>
                </div>
                <ChevronRight size={16} className="text-ink-subtle shrink-0" aria-hidden="true" />
              </Link>
            );
          })
        )}
      </div>

      {/* It stays when a page could not be read: «Anterior» goes back to one that could. */}
      <div className="mt-2 rounded-xl border border-line bg-surface-elevated [&>div]:border-t-0">
        <DataTablePagination
          state={pagination}
          onChange={paginate}
          pageSizes={PANEL_PAGE_SIZES}
          loading={loading}
          failed={failed || testFilterUnavailable}
        />
      </div>
    </div>
  );
}
