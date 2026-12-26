'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { panelReadService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { PageButton } from '@/components/data/DataTablePagination';
import { StatusBadge } from '@/components/data/StatusBadge';
import { useRecordSection } from '@/hooks/useRecordSection';
import { formatAdminDate } from '@/lib/formatDate';
import { rideTypeLabel } from '@/lib/rideType';
import { RecordSectionState } from './RecordSectionState';

export function RecordPagination({ page, next, loading, onPage }: { page: number; next: boolean; loading: boolean; onPage: (page: number) => void }) {
  const { t } = useTranslation('admin');
  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-muted" aria-label={t('records.pages')}>
      <PageButton to="previous" disabled={page === 0} onClick={() => onPage(page - 1)}>{t('records.previous')}</PageButton>
      <span aria-live="polite">{t('records.page', { page: page + 1 })}</span>
      <PageButton to="next" disabled={!next || loading} onClick={() => onPage(page + 1)}>{t('records.next')}</PageButton>
    </nav>
  );
}

/** The key on the inner component also resets pagination when the subject changes. */
export function RecordRides({ id, driver = false, refreshKey }: { id: string; driver?: boolean; refreshKey?: unknown }) {
  return <RideHistory key={`${driver}:${id}`} id={id} driver={driver} refreshKey={refreshKey} />;
}
function RideHistory({ id, driver, refreshKey }: { id: string; driver: boolean; refreshKey?: unknown }) {
  const { t } = useTranslation('admin');
  const [page, setPage] = useState(0);
  const read = useCallback(() => {
    void refreshKey;
    return driver ? panelReadService.getRecentRidesForDriver(id, page) : panelReadService.getRecentRidesForUser(id, page);
  }, [id, driver, page, refreshKey]);
  const state = useRecordSection(`${driver}:${id}:${page}`, read);
  return <SectionCard title={t(driver ? 'records.driver_rides' : 'records.passenger_rides')}>
    {state.loading || state.unavailable ? <RecordSectionState loading={state.loading} retry={state.retry} /> : !state.data?.length ?
      <p>{t(page === 0 ? 'records.no_rides' : 'records.history_end')}</p> :
      <ul className="divide-y divide-line">{state.data.map(ride => <li key={ride.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <Link className="min-w-0 break-words text-primary-700 hover:underline dark:text-primary-400" href={`/rides/${ride.id}`}>
          <span className="font-mono">#{ride.id.slice(0, 8)}</span>{' · '}{formatAdminDate(ride.created_at)}
          <span className="block">{ride.pickup_address} → {ride.dropoff_address}</span>
          <span className="block text-xs text-ink-muted">{rideTypeLabel(t, ride.service_type, ride.ride_mode)}</span>
        </Link><StatusBadge domain="ride" status={ride.status} />
      </li>)}</ul>}
    <RecordPagination page={page} next={state.data?.length === 20} loading={state.loading} onPage={setPage} />
  </SectionCard>;
}
