'use client';

import { useCallback, useEffect } from 'react';
import { panelReadService, reviewService } from '@tricigo/api';
import type { ReviewSummary, VehicleType } from '@tricigo/types';
import { requiredDocumentTypes } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useRecordSection } from '@/hooks/useRecordSection';
import { RecordSectionState } from './RecordSectionState';


export function RecordRating({ userId, onSummary }: { userId: string; onSummary?: (summary: ReviewSummary) => void }) {
  const { t } = useTranslation('admin');
  const read = useCallback(() => reviewService.getReviewSummary(userId), [userId]);
  const state = useRecordSection(userId, read);
  useEffect(() => { if (state.data) onSummary?.(state.data); }, [state.data, onSummary]);
  if (state.loading || state.unavailable || !state.data) return <RecordSectionState loading={state.loading} retry={state.retry} />;
  return <span>{state.data.total_reviews === 0 ? t('records.no_ratings') : Number(state.data.average_rating).toFixed(1)}</span>;
}

export function RecordLastRide({ driverId }: { driverId: string }) {
  const { t } = useTranslation('admin');
  const read = useCallback(() => panelReadService.getLastCompletedRideForDriver(driverId), [driverId]);
  const state = useRecordSection(driverId, read);
  if (state.loading || state.unavailable) return <RecordSectionState loading={state.loading} retry={state.retry} />;
  if (!state.data) return <span>{t('records.no_rides')}</span>;
  const time = state.data.completed_at ? Date.parse(state.data.completed_at) : NaN;
  if (!Number.isFinite(time)) return <RecordSectionState />;
  return <span>{t('panel_view.driver_days_since', { days: Math.max(0, Math.floor((Date.now() - Number(time)) / 86_400_000)) })}</span>;
}

export function RecordDocumentSummary({ documents, unavailable, retry, vehicleType }: {
  documents: { document_type: string; is_verified: boolean }[]; unavailable: boolean; retry?: () => void;
  /** The required set depends on the vehicle: a bicycle has no license or circulación (TG-4). */
  vehicleType?: VehicleType | null;
}) {
  const { t } = useTranslation('admin');
  if (unavailable) return <RecordSectionState retry={retry} />;
  const requiredTypes = requiredDocumentTypes(vehicleType);
  const required = requiredTypes.filter(type => documents.some(d => d.document_type === type && d.is_verified)).length;
  return <div className="space-y-1 text-xs text-ink-muted">
    <p>{t('records.required_documents', { done: required, total: requiredTypes.length })}</p>
    <p>{t('records.uploaded_documents', { done: documents.filter(d => d.is_verified).length, total: documents.length })}</p>
    <p>{t('records.documents_hint')}</p>
  </div>;
}
