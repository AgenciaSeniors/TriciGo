'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Users, UserX } from 'lucide-react';
import { adminService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { User } from '@tricigo/types';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { formatAdminDate } from '@/lib/formatDate';
import { exportToCsv } from '@/lib/exportCsv';
import { usePanelList, PANEL_PAGE_SIZES } from '@/hooks/usePanelList';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { USER_ROLE_LABEL, labelFor } from '@/lib/labels';
import { personLabel } from '@/components/data/PersonCell';

// 'team' = the four panel roles (admin, super_admin, marketing, operator), read on the server.
type RoleFilter = 'all' | 'customer' | 'driver' | 'team';

const ROLE_CLASS: Record<string, string> = {
  customer: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  driver: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  admin: 'bg-primary-500/10 text-primary-700 dark:text-primary-400',
  super_admin: 'bg-red-500/10 text-red-700 dark:text-red-400',
  marketing: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  operator: 'bg-teal-500/10 text-teal-700 dark:text-teal-400',
};

const EMPTY_FILTERS = {
  search: '',
  dateFrom: '',
  dateTo: '',
  isActive: '',
};

type AdvancedFilters = typeof EMPTY_FILTERS;

/**
 * The name cell: the same label as a person link (name, phone, real email or the id), then the
 * email when it is not already the label. The service already turned a placeholder address into null.
 */
function userNameLines(u: User): string[] {
  const label = personLabel(u.id, u);
  return u.email && u.email !== label ? [label, u.email] : [label];
}

export default function UsersPage() {
  const { t } = useTranslation('admin');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 300);
  const { filters: query, filter, rows: users, loading, error, refresh, sort, setSort, pagination, paginate } =
    usePanelList({ ...EMPTY_FILTERS, isActive: undefined as boolean | undefined, role: 'all' as RoleFilter },
      adminService.getUsersPage, adminService.getUsersTotal);
  const { role: roleFilter, dateFrom, dateTo, isActive } = query;
  const filters = { search, dateFrom, dateTo, isActive: isActive === undefined ? '' : String(isActive) };

  const ROLE_TABS: StatusTab<RoleFilter>[] = useMemo(() => [
    { id: 'all', label: t('users.filter_all', { defaultValue: 'Todos' }) },
    { id: 'customer', label: t('users.filter_customer', { defaultValue: 'Pasajeros' }), tone: 'info' },
    { id: 'driver', label: t('users.filter_driver', { defaultValue: 'Conductores' }), tone: 'warning' },
    { id: 'team', label: t('users.filter_team'), tone: 'primary' },
  ], [t]);

  useEffect(() => {
    if (search === debouncedSearch && debouncedSearch !== query.search) filter({ search: debouncedSearch });
  }, [search, debouncedSearch, query.search, filter]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  function updateFilter(key: keyof AdvancedFilters, value: string) {
    if (key === 'search') setSearch(value);
    else if (key === 'isActive') filter({ isActive: value ? value === 'true' : undefined });
    else filter({ [key]: value });
  }

  function clearFilters() {
    setSearch('');
    filter({ ...EMPTY_FILTERS, isActive: undefined, role: 'all' });
  }

  const handleExportCsv = useCallback(() => {
    exportToCsv(
      users.map((u) => ({ ...u, role: labelFor(t, USER_ROLE_LABEL, u.role) })) as unknown as Record<string, unknown>[],
      [
        { key: 'full_name', label: t('users.col_name', { defaultValue: 'Nombre' }) },
        { key: 'phone', label: t('users.col_phone', { defaultValue: 'Teléfono' }) },
        { key: 'email', label: t('users.col_email', { defaultValue: 'Email' }) },
        { key: 'role', label: t('users.col_role', { defaultValue: 'Rol' }) },
        { key: 'is_active', label: t('users.col_active', { defaultValue: 'Activo' }), format: (v) => (v ? t('users.yes', { defaultValue: 'Sí' }) : t('users.no', { defaultValue: 'No' })) },
        { key: 'created_at', label: t('users.col_registered', { defaultValue: 'Registrado' }) },
        // mig 00618 — null/absent = never asked about marketing messages.
        {
          key: 'marketing_opt_in',
          label: t('users.csv_marketing', { defaultValue: 'Acepta novedades' }),
          format: (v) =>
            v === true
              ? t('users.yes', { defaultValue: 'Sí' })
              : v === false
                ? t('users.no', { defaultValue: 'No' })
                : t('users.csv_unknown', { defaultValue: 'Sin respuesta' }),
        },
      ],
      'users',
    );
  }, [users, t]);

  const columns: DataColumn<User>[] = useMemo(
    () => [
      {
        id: 'full_name',
        truncate: { maxWidth: '14rem', text: (u) => userNameLines(u).join(' · ') },
        header: t('users.col_name', { defaultValue: 'Nombre' }),
        cell: (u) => {
          const [label, email] = userNameLines(u);
          return (
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium text-ink">{label}</span>
              {email && <span className="truncate text-[11.5px] text-ink-muted">{email}</span>}
            </span>
          );
        },
        sortKey: 'full_name',
        primary: true,
      },
      {
        id: 'phone',
        header: t('users.col_phone', { defaultValue: 'Teléfono' }),
        cell: (u) => u.phone || '—',
        mono: true,
        hideBelow: 'md',
        width: '160px',
      },
      {
        id: 'role',
        header: t('users.col_role', { defaultValue: 'Rol' }),
        cell: (u) => (
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
              ROLE_CLASS[u.role] ?? 'bg-surface-sunken text-ink-muted'
            }`}
          >
            {labelFor(t, USER_ROLE_LABEL, u.role)}
          </span>
        ),
        width: '130px',
      },
      {
        id: 'is_active',
        header: t('users.col_status', { defaultValue: 'Estado' }),
        cell: (u) =>
          u.is_active ? (
            <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              {t('users.status_active', { defaultValue: 'Activo' })}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-400">
              {t('users.status_blocked')}
            </span>
          ),
        width: '110px',
      },
      {
        id: 'created_at',
        header: t('users.col_registered', { defaultValue: 'Registrado' }),
        cell: (u) => <span className="text-ink-muted">{formatAdminDate(u.created_at)}</span>,
        sortKey: 'created_at',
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
            {t('users.page_eyebrow', { defaultValue: 'Gente · pasajeros' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('users.title', { defaultValue: 'Usuarios' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('users.page_description')}
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={users.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" />
          {t('users.export_csv', { defaultValue: 'Exportar CSV' })}
        </button>
      </div>

      <FilterBar<RoleFilter>
        tabs={ROLE_TABS}
        activeTab={roleFilter}
        onTabChange={(id) => {
          filter({ role: id });
        }}
        search={{
          value: filters.search,
          onChange: (v) => updateFilter('search', v),
          placeholder: t('users.search_placeholder'),
        }}
        activeFilterCount={activeFilterCount - (filters.search ? 1 : 0)}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('users.filter_state_label', { defaultValue: 'Estado' })}
            </span>
            <select
              value={filters.isActive}
              onChange={(e) => updateFilter('isActive', e.target.value)}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            >
              <option value="">{t('users.filter_all', { defaultValue: 'Todos' })}</option>
              <option value="true">{t('users.filter_active', { defaultValue: 'Activos' })}</option>
              <option value="false">{t('users.filter_blocked')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('users.filter_desde', { defaultValue: 'Desde' })}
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
              {t('users.filter_hasta', { defaultValue: 'Hasta' })}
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
              {t('users.clear_all', { defaultValue: 'Limpiar todo' })}
            </button>
          </div>
        )}
      </FilterBar>

      <DataTable<User>
        columns={columns}
        rows={users}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={refresh}
        empty={
          activeFilterCount > 0 || roleFilter !== 'all'
            ? {
                icon: UserX,
                title: t('users.empty_filtered_title', { defaultValue: 'Sin usuarios que coincidan' }),
                body: t('users.empty_filtered_body', { defaultValue: 'Prueba limpiar los filtros o cambiar la pestaña.' }),
                action: { label: t('users.empty_filtered_action', { defaultValue: 'Limpiar filtros' }), onClick: clearFilters },
              }
            : {
                icon: Users,
                title: t('users.empty_zero_title', { defaultValue: 'Sin usuarios aún' }),
                body: t('users.empty_zero_body', { defaultValue: 'Cuando alguien se registre, va a aparecer aquí.' }),
              }
        }
        rowHref={(u) => `/users/${u.id}`}
        sort={sort}
        onSortChange={setSort}
        pagination={pagination}
        pageSizes={PANEL_PAGE_SIZES}
        onPaginationChange={paginate}
      />
    </div>
  );
}
