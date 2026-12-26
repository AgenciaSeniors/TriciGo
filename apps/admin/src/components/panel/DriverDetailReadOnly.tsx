'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { RecordRides } from '@/components/panel/RecordRides';
import { RecordWalletEntries } from '@/components/panel/RecordWalletEntries';

import { ArrowLeft } from 'lucide-react';
import { panelReadService } from '@tricigo/api';
import type { ReviewSummary } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { StatusBadge } from '@/components/data/StatusBadge';
import { SectionCard } from '@/components/dashboard/SectionCard';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { formatAdminDate } from '@/lib/formatDate';
import {
  DOC_TYPE_LABEL, RISK_LEVEL_LABEL, SCORE_EVENT_LABEL, VEHICLE_TYPE_LABEL, labelFor, municipalityLabel, provinceLabel,
} from '@/lib/labels';
import { Field } from './Field';
import { RecordLastRide, RecordDocumentSummary } from './RecordPersonSummary';
import { useRecordSection } from '@/hooks/useRecordSection';
import { personLabel } from '@/components/data/PersonCell';
import { RecordSectionState } from './RecordSectionState';
import { ReviewsReadOnly } from './ReviewsReadOnly';

/** A driver as marketing sees it (00663): no wallet, files, selfies, contract, identity or actions. */
export function DriverDetailReadOnly({ driverId }: { driverId: string }) {
  const { t } = useTranslation('admin');
  const [review, setReview] = useState<{ userId: string; summary: ReviewSummary | null } | null>(null);
  const receiveSummary = useCallback((userId: string, summary: ReviewSummary | null) => setReview({ userId, summary }), []);
  const read = useCallback(() => panelReadService.getDriverDetail(driverId), [driverId]);
  const section = useRecordSection(driverId, read);
  const data = section.data;
  const error = section.unavailable;
  const load = section.retry;

  // The same back link as the admin driver page.
  const backLink = (
    <Link
      href="/drivers"
      className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-muted transition-colors hover:text-ink"
    >
      <ArrowLeft size={14} />
      {t('drivers.back_to_list', { defaultValue: 'Conductores' })}
    </Link>
  );

  if (error) return <>{backLink}<AdminErrorBanner message={t('panel_view.not_available')} onRetry={() => void load()} /></>;
  if (data === undefined) return <>{backLink}<AdminTableSkeleton rows={6} columns={2} /></>;
  if (data === null) {
    return (
      <>
        {backLink}
        <p className="py-24 text-center text-ink-subtle">{t('drivers.driver_not_found', { defaultValue: 'Conductor no encontrado' })}</p>
      </>
    );
  }

  const { profile: p, documents, scoreEvents, churn, churnUnavailable } = data;
  // acceptance_rate is already a percentage (0-100); null until he has 5 offers answered or expired (00853).
  const pct = (v: number | null) => (v == null ? '—' : `${Math.round(Number(v))}%`);
  const vehicle = [
    p.vehicle_type ? labelFor(t, VEHICLE_TYPE_LABEL, p.vehicle_type) : null,
    p.vehicle_make, p.vehicle_model, p.vehicle_color, p.vehicle_year,
  ].filter(Boolean).join(' · ');


  return (
    <div>
      {backLink}
      <div className="flex flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold text-ink">{personLabel(p.user_id, p)}</h1>
          <StatusBadge domain="driver" status={p.status} size="md" />
          {p.phone ? <span className="text-[12.5px] text-ink-muted">{p.phone}</span> : null}
          <Link href={`/users/${p.user_id}`} className="text-sm text-primary-700 hover:underline dark:text-primary-400">
            {t('people.user_record')}
          </Link>
        </header>

        <SectionCard title={t('panel_view.driver_profile', { defaultValue: 'Perfil' })}>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t('panel_view.driver_signed_up', { defaultValue: 'Alta' })}>{formatAdminDate(p.created_at)}</Field>
            <Field label={t('panel_view.driver_approved', { defaultValue: 'Aprobado' })}>{formatAdminDate(p.approved_at)}</Field>
            <Field label={t('panel_view.driver_last_seen', { defaultValue: 'Última vez en línea' })}>{formatAdminDate(p.last_heartbeat_at)}</Field>
            {/* Only the authoritative review count distinguishes an unrated default. */}
            <Field label={t('panel_view.driver_rating', { defaultValue: 'Calificación' })}>{review?.userId !== p.user_id ? <RecordSectionState loading /> : !review.summary ? <RecordSectionState retry={load} /> : review.summary.total_reviews === 0 ? t('records.no_ratings') : Number(review.summary.average_rating).toFixed(1)}</Field>
            <Field label={t('panel_view.driver_rides', { defaultValue: 'Viajes completados' })}>{p.total_rides_completed}</Field>
            <Field label={t('panel_view.driver_acceptance', { defaultValue: 'Tasa de aceptación' })}>{pct(p.acceptance_rate)}</Field>
            <Field label={t('panel_view.driver_area', { defaultValue: 'Municipio' })}>{[p.municipality && municipalityLabel(t, p.municipality), p.province && provinceLabel(t, p.province)].filter(Boolean).join(', ') || '—'}</Field>
            <Field label={t('panel_view.driver_vehicle', { defaultValue: 'Vehículo' })}>{vehicle || '—'}</Field>
            <Field label={t('panel_view.driver_plate', { defaultValue: 'Chapa' })}>{p.plate_number || '—'}</Field>
            {p.cargo_only && <Field label={t('drivers.filter_work_aria')}>{t('drivers.cargo_only')}</Field>}
            {p.suspended_at && (
              <Field label={t('panel_view.driver_suspended', { defaultValue: 'Suspendido' })}>
                {formatAdminDate(p.suspended_at)}{p.suspended_reason ? ` · ${p.suspended_reason}` : ''}
              </Field>
            )}
            {churnUnavailable ? (
              <Field label={t('panel_view.driver_churn', { defaultValue: 'Riesgo de abandono' })}><RecordSectionState retry={load} /></Field>
            ) : churn ? (
              <Field label={t('panel_view.driver_churn', { defaultValue: 'Riesgo de abandono' })}>
                {churn.risk_level ? labelFor(t, RISK_LEVEL_LABEL, churn.risk_level) : '—'}

              </Field>
            ) : null}
          </dl>
        </SectionCard>

        <Field label={t('records.last_ride')}><RecordLastRide driverId={p.id} /></Field>
        <Field label={t('records.duplicate_plate')}><RecordSectionState /></Field>
        <SectionCard
          title={t('panel_view.driver_documents', { defaultValue: 'Documentos' })}
          description={t('panel_view.driver_documents_hint', { defaultValue: 'Qué subió y si está aprobado. Los archivos solo los abre un administrador.' })}
        >
          <RecordDocumentSummary documents={documents} vehicleType={p.vehicle_type} unavailable={data.documentsUnavailable || data.documentsIncomplete} retry={load} />
          {data.documentsUnavailable ? <RecordSectionState retry={load} /> : documents.length === 0 ? (
            <p className="text-[13px] text-ink-muted">{t('panel_view.driver_no_documents', { defaultValue: 'No subió documentos.' })}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {documents.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="text-ink">{labelFor(t, DOC_TYPE_LABEL, d.document_type)}</span>
                  <span className="text-ink-muted">
                    {d.is_verified
                      ? t('panel_view.doc_approved', { defaultValue: 'Aprobado' })
                      : d.rejection_reason
                        ? `${t('panel_view.doc_rejected', { defaultValue: 'Rechazado' })} · ${d.rejection_reason}`
                        : t('panel_view.doc_pending', { defaultValue: 'Pendiente' })}
                    {' · '}{formatAdminDate(d.uploaded_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        {data.scoreEventsUnavailable && <SectionCard title={t('panel_view.driver_score_events')}><RecordSectionState retry={load} /></SectionCard>}
        {scoreEvents.length > 0 && (
          <SectionCard title={t('panel_view.driver_score_events', { defaultValue: 'Eventos de puntaje' })}>
            <ul className="flex flex-col gap-1.5">
              {scoreEvents.map((e) => (
                <li key={e.id} className="flex flex-wrap gap-2 text-[13px]">
                  <span className="w-40 shrink-0 text-ink-muted">{formatAdminDate(e.created_at)}</span>
                  <span className="text-ink">{labelFor(t, SCORE_EVENT_LABEL, e.event_type)}</span>
                  <span className="text-ink-muted">{e.delta > 0 ? `+${e.delta}` : e.delta}</span>
                </li>
              ))}
            </ul>
          </SectionCard>
        )}

        <RecordRides id={p.id} driver />
        <RecordWalletEntries userId={p.user_id} driver driverRecord />
        <ReviewsReadOnly userId={p.user_id} onSummary={receiveSummary} />
      </div>
    </div>
  );
}
