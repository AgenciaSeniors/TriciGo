'use client';

import { useCallback } from 'react';
import dynamic from 'next/dynamic';
import { locationService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { usePanelRole } from '@/lib/panelRole';
import { useRecordSection } from '@/hooks/useRecordSection';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { RecordSectionState } from './RecordSectionState';
import type { RideMapPoints } from './RideRecordMapCanvas';

const Canvas = dynamic(() => import('./RideRecordMapCanvas'), { ssr: false });
export function RideRecordMap({ rideId, driverId, endpoints, refreshKey }: { rideId: string; driverId: string | null; endpoints?: RideMapPoints; refreshKey?: unknown }) {
  const { t } = useTranslation('admin');
  const { role, loading } = usePanelRole();
  const allowed = !loading && (role === 'admin' || role === 'super_admin');
  const read = useCallback(() => { void refreshKey; return locationService.getRideTrack(rideId, driverId); }, [rideId, driverId, refreshKey]);
  const state = useRecordSection(`${role}:${rideId}:${driverId}`, read, allowed);
  const points = endpoints ?? { pickup: null, dropoff: null };
  const segments = state.data?.segments ?? [];
  const canMap = !loading && (allowed || role === 'operator');
  return <SectionCard title={t('records.map')}>
    {canMap && (points.pickup || points.dropoff || segments.length) ? <Canvas key={`${rideId}:${driverId}`} endpoints={points} segments={segments} /> : <RecordSectionState />}
    <div className="mt-3"><h3 className="mb-1 text-sm font-medium">{t('records.trail')}</h3>
      {state.loading || state.unavailable ? <RecordSectionState loading={state.loading} retry={allowed ? state.retry : undefined} /> :
        <p className="text-sm text-ink-muted">{t(state.data?.partial ? 'records.partial_trail' : segments.length ? 'records.recorded_trail' : 'records.no_trail')}</p>}
    </div>
  </SectionCard>;
}
