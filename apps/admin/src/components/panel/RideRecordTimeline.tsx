'use client';

import type { RideStatus, RideTransition } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { cancellationReasonText } from '@tricigo/utils';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { StatusBadge } from '@/components/data/StatusBadge';
import { formatAdminDate } from '@/lib/formatDate';
import { RecordSectionState } from './RecordSectionState';

interface TimelineRide {
  created_at: string; accepted_at: string | null; driver_arrived_at: string | null; pickup_at: string | null;
  arrived_at_destination_at?: string | null; completed_at: string | null; canceled_at: string | null;
  is_scheduled?: boolean;
}
export function RideRecordTimeline({ ride, transitions, unavailable, retry }: { ride: TimelineRide; transitions: RideTransition[]; unavailable: boolean; retry?: () => void }) {
  const { t } = useTranslation('admin');
  const isCreated = (item: { to_status: RideStatus; created_at: string }) => item.to_status === 'searching' && Date.parse(item.created_at) === Date.parse(ride.created_at);
  const initial = transitions.some(isCreated);
  const fallback: [RideStatus, string | null | undefined][] = [
    ['searching', ride.created_at], ['accepted', ride.accepted_at], ['arrived_at_pickup', ride.driver_arrived_at],
    ['in_progress', ride.pickup_at], ['arrived_at_destination', ride.arrived_at_destination_at], ['completed', ride.completed_at], ['canceled', ride.canceled_at],
  ];
  const items = transitions.length ? [
    ...(!initial ? [{ id: 'created', to_status: 'searching' as RideStatus, created_at: ride.created_at, reason: null }] : []),
    ...transitions,
  ] : fallback.filter((row): row is [RideStatus, string] => !!row[1]).map(([status, time]) => ({ id: status, to_status: status, created_at: time, reason: null }));
  items.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return <SectionCard title={t('panel_view.ride_timeline')} description={!unavailable && transitions.length === 0 ? t('records.stored_times') : undefined}>
    {unavailable ? <RecordSectionState retry={retry} /> : <ol className="space-y-3">{items.map(item => <li key={item.id} className="flex flex-wrap items-center gap-3 text-sm">
      <time className="text-ink-muted">{formatAdminDate(item.created_at)}</time>
      {item.id === 'created' || isCreated(item) ? <span>{t('records.request_created')}</span> : <StatusBadge domain="ride" status={item.to_status} />}
      {item.reason && <span className="break-words text-ink-muted">{cancellationReasonText(item.reason, t, ride)}</span>}
    </li>)}</ol>}
  </SectionCard>;
}
