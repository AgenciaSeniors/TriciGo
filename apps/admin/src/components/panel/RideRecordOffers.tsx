'use client';

import { useCallback } from 'react';
import { rideAssistService, type RideAssistOffer } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { PersonCell } from '@/components/data/PersonCell';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { usePanelRole } from '@/lib/panelRole';
import { useRecordSection } from '@/hooks/useRecordSection';
import { formatAdminDate } from '@/lib/formatDate';
import { RecordSectionState } from './RecordSectionState';

function validOffer(offer: unknown): offer is RideAssistOffer {
  if (!offer || typeof offer !== 'object') return false;
  const o = offer as Record<string, unknown>;
  return typeof o.driver_profile_id === 'string' && typeof o.driver_name === 'string'
    && ['pending', 'accepted', 'rejected', 'expired', 'superseded'].includes(String(o.status))
    && typeof o.offered_at === 'string' && typeof o.expires_at === 'string'
    && (o.responded_at == null || typeof o.responded_at === 'string')
    && (o.last_sent_at == null || typeof o.last_sent_at === 'string');
}
export function RideRecordOffers({ rideId, refreshKey }: { rideId: string; refreshKey?: unknown }) {
  const { t } = useTranslation('admin');
  const { role, loading } = usePanelRole();
  const allowed = !loading && (role === 'admin' || role === 'super_admin' || role === 'operator');
  const read = useCallback(async () => {
    void refreshKey;
    const context = await rideAssistService.getAssistContext(rideId);
    if (!context || !Array.isArray(context.offers) || !context.offers.every(validOffer)) throw new Error('Invalid offers');
    return context.offers;
  }, [rideId, refreshKey]);
  const state = useRecordSection(`${role}:${rideId}`, read, allowed);
  return <SectionCard title={t('records.sent_offers')} description={t('records.offers_hint')}>
    {state.loading || state.unavailable ? <RecordSectionState loading={state.loading} retry={allowed ? state.retry : undefined} /> : !state.data?.length ?
      <p>{t('records.no_offers')}</p> : <ul className="divide-y divide-line">{state.data.map(o => <li className="space-y-2 py-3 text-sm" key={o.driver_profile_id}>
        <div className="flex flex-wrap items-center justify-between gap-2"><PersonCell driver id={o.driver_profile_id} person={{ full_name: o.driver_name }} /><span>{t(`ride_assist.offer_status_${o.status}`)}</span></div>
        <dl className="grid grid-cols-1 gap-2 text-xs text-ink-muted sm:grid-cols-2">
          <div><dt>{t('records.first_sent')}</dt><dd>{formatAdminDate(o.offered_at)}</dd></div>
          <div><dt>{t('records.last_sent')}</dt><dd>{formatAdminDate(o.last_sent_at ?? o.offered_at)}</dd></div>
          <div><dt>{t('records.expires')}</dt><dd>{formatAdminDate(o.expires_at)}</dd></div>
          <div><dt>{t('records.responded')}</dt><dd>{o.responded_at ? formatAdminDate(o.responded_at) : t('records.no_response')}</dd></div>
        </dl>
      </li>)}</ul>}
  </SectionCard>;
}
