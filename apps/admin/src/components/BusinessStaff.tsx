'use client';

// Who works in a company, on /businesses/[id] (TG-444). It reads on its own: a
// list that failed says so and is read again, and the company stays on the page.

import { useCallback, useEffect } from 'react';
import { Users } from 'lucide-react';
import { businessService, corporateService, type PanelPageOptions } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import type { CorporateEmployeeWithUser } from '@tricigo/types';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { PANEL_PAGE_SIZES, usePanelList } from '@/hooks/usePanelList';
import { useRecordSection } from '@/hooks/useRecordSection';
import { CORPORATE_ROLE_LABEL, labelFor } from '@/lib/labels';

/** The page gives it a key with the signed-in person, and starts over with another company. */
export function BusinessStaff({ accountId }: { accountId: string }) {
  const { t } = useTranslation('admin');
  const getPage = useCallback((page: PanelPageOptions<unknown>) => corporateService.getEmployeesPage(accountId, page), [accountId]);
  const getTotal = useCallback((_filters: unknown, signal: AbortSignal) => corporateService.getAccountEmployeeCount(accountId, signal), [accountId]);
  const { rows, total, loading, failed, refresh, pagination, paginate } = usePanelList({}, getPage, getTotal, { pageSize: 50 });
  // The company removes people while a page is open here, and the next one is empty:
  // one page back, until there is somebody. usePanelList does it only after a refresh.
  const { page, pageSize } = pagination;
  const emptied = !loading && !failed && rows.length === 0 && page > 0;
  useEffect(() => { if (emptied) paginate({ page: page - 1, pageSize }); }, [emptied, page, pageSize, paginate]);

  // Who may ask for the shipments of a pilot business (00843). Nothing of it for another company, or
  // before the server has it; one that could not be read is not a no.
  const readBookers = useCallback(async () => {
    const [pilot, ids] = await Promise.all([
      businessService.isPilot(accountId).catch(() => false),
      businessService.getBookers(accountId).catch(() => undefined),
    ]);
    return ids !== null && (pilot || ids?.length) ? { ids } : null;
  }, [accountId]);
  const bookers = useRecordSection(accountId, readBookers).data;

  const columns: DataColumn<CorporateEmployeeWithUser>[] = [
    { id: 'name', header: t('common.name', { defaultValue: 'Nombre' }), cell: (person) => person.users.full_name || '-', primary: true },
    { id: 'phone', header: t('common.phone', { defaultValue: 'Teléfono' }), cell: (person) => person.users.phone || '-', secondary: true },
    {
      id: 'role',
      header: t('common.role', { defaultValue: 'Rol' }),
      cell: (person) => (
        <span className={`px-2 py-0.5 rounded text-xs ${person.role === 'admin' ? 'bg-purple-100 text-purple-700' : 'bg-blue-50 text-blue-700'}`}>
          {labelFor(t, CORPORATE_ROLE_LABEL, person.role)}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('common.status', { defaultValue: 'Estado' }),
      cell: () => <span className="px-2 py-0.5 rounded text-xs bg-green-100 text-green-700">{t('common.active', { defaultValue: 'Activo' })}</span>,
    },
    ...(bookers ? [{
      id: 'can_book',
      header: t('businesses.pilot_can_book'),
      cell: (person: CorporateEmployeeWithUser) => (bookers.ids ? t(bookers.ids.includes(person.user_id) ? 'businesses.pilot_yes' : 'businesses.pilot_no') : '-'),
    }] : []),
  ];

  return (
    <section>
      {/* Without a number while nobody knows it: the rows of a page are not how many there are. */}
      <h3 className="text-sm font-medium text-ink-muted mb-3">{t('businesses.employees_title')}{total !== null && ` (${total})`}</h3>
      <DataTable
        columns={columns}
        rows={rows}
        keyField="id"
        loading={loading || emptied}
        error={failed ? t('businesses.employees_error') : null}
        onRetry={refresh}
        empty={{ icon: Users, title: t('businesses.no_employees', { defaultValue: 'Sin empleados' }) }}
        // Nobody knows what is on a page that failed: its footer would say that there is nothing.
        pagination={failed ? undefined : pagination}
        onPaginationChange={paginate}
        pageSizes={PANEL_PAGE_SIZES}
        density="dense"
      />
    </section>
  );
}
