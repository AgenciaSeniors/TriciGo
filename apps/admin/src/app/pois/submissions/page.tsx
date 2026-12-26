'use client';

import { useCallback, useState } from 'react';
import { MapPin, Check, X, ExternalLink, Filter } from 'lucide-react';
import { PersonCell } from '@/components/data/PersonCell';
import { useRecordSection } from '@/hooks/useRecordSection';
import { getSupabaseClient, poiService, type PoiSubmission as Submission } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { usePanelCan } from '@/lib/usePanelCan';
import { formatAdminDate } from '@/lib/formatDate';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { POI_CATEGORY_LABEL, POI_SUBMISSION_STATUS_LABEL, SUBMITTER_ROLE_LABEL, labelFor } from '@/lib/labels';

// ============================================================
// POI moderation panel (PR 3 of POI parity program)
//
// Lists crowdsourced submissions awaiting admin review. Each row has:
//   - Name, category, submitter role, time submitted
//   - Lat/lng + "Ver en Google Maps" link
//   - Approve button → adds to cuba_pois with source='crowdsource'
//   - Reject button → asks for the reason in AdminConfirmModal (never window.prompt, TG-140)
//
// MVP scope: list pending + approve/reject. No map preview, no bulk
// actions, no filtering by submitter — those are follow-ups.
// ============================================================


type StatusFilter = 'pending' | 'approved' | 'rejected' | 'all';

export default function PoisSubmissionsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { can } = usePanelCan();
  const canAct = can('pois.act');
  const [status, setStatus] = useState<StatusFilter>('pending');
  const [actingId, setActingId] = useState<string | null>(null);
  // The row each dialog is about; null = closed.
  const [approveTarget, setApproveTarget] = useState<Submission | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Submission | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const closeApprove = useCallback(() => setApproveTarget(null), []);
  const closeReject = useCallback(() => setRejectTarget(null), []);

  const read = useCallback(() => poiService.listSubmissions(status), [status]);
  const section = useRecordSection(status, read);
  const submissions = section.data ?? [];
  const loading = section.loading;
  const error = section.unavailable ? t('panel_view.not_available') : null;
  const load = section.retry;

  const handleApprove = async (id: string) => {
    setApproveTarget(null);
    setActingId(id);
    try {
      const supabase = getSupabaseClient();
      const { data, error: err } = await supabase.rpc('approve_poi_submission', {
        p_submission_id: id,
      });
      if (err) throw err;
      const result = data as { success?: boolean; error?: string; promoted_poi_id?: number };
      if (result?.error) {
        showToast('error', `Error: ${result.error}`);
      } else {
        showToast('success', `Aprobado: lugar #${result.promoted_poi_id}`);
        load();
      }
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Falló');
    } finally {
      setActingId(null);
    }
  };

  const handleReject = async (id: string, reason: string) => {
    if (!reason.trim()) return;
    setRejectTarget(null);
    setActingId(id);
    try {
      const supabase = getSupabaseClient();
      const { data, error: err } = await supabase.rpc('reject_poi_submission', {
        p_submission_id: id,
        p_reason: reason.trim(),
      });
      if (err) throw err;
      const result = data as { success?: boolean; error?: string };
      if (result?.error) {
        showToast('error', `Error: ${result.error}`);
      } else {
        showToast('success', 'Rechazado');
        load();
      }
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Falló');
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-white">
            {t('header.page.poi_submissions')}
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            {t('poi_submissions.description')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Filter size={16} className="text-neutral-500" />
          <select
            aria-label={t('poi_submissions.filter_label')}
            value={status}
            onChange={(e) => setStatus(e.target.value as StatusFilter)}
            className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm"
          >
            <option value="pending">{t('poi_submissions.filter_pending')}</option>
            <option value="approved">{t('poi_submissions.filter_approved')}</option>
            <option value="rejected">{t('poi_submissions.filter_rejected')}</option>
            <option value="all">{t('poi_submissions.filter_all')}</option>
          </select>
        </div>
      </div>

      {error ? (
        <div role="alert" className="p-4 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm">
          {error}
          <button type="button" onClick={load} className="ml-3 underline">{t('records.retry')}</button>
        </div>
      ) : loading ? (
        <div role="status">
          <span className="sr-only">{t('common.loading')}</span>
          <AdminTableSkeleton columns={6} />
        </div>
      ) : submissions.length === 0 ? (
        <DataEmptyState
          icon={MapPin}
          title={t(`poi_submissions.empty_${status}`)}
          action={status === 'all' ? undefined : {
            label: t('poi_submissions.view_all'),
            onClick: () => setStatus('all'),
          }}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-700">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
              <tr>
                <th className="px-4 py-3 text-left font-semibold">Nombre</th>
                <th className="px-4 py-3 text-left font-semibold">Categoría</th>
                <th className="px-4 py-3 text-left font-semibold">Ubicación</th>
                <th className="px-4 py-3 text-left font-semibold">Sugerido por</th>
                <th className="px-4 py-3 text-left font-semibold">{t('common.date')}</th>
                <th className="px-4 py-3 text-right font-semibold">Acción</th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((s) => (
                <tr key={s.id} className="border-t border-neutral-200 dark:border-neutral-700">
                  <td className="px-4 py-3">
                    <div className="font-medium text-neutral-900 dark:text-white">{s.name}</div>
                    {s.notes && <div className="text-xs text-neutral-500 mt-1">Nota: {s.notes}</div>}
                    {s.rejection_reason && (
                      <div className="text-xs text-red-500 mt-1">Razón rechazo: {s.rejection_reason}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-neutral-600 dark:text-neutral-400">{labelFor(t, POI_CATEGORY_LABEL, s.tricigo_category)}</td>
                  <td className="px-4 py-3">
                    <a
                      href={`https://www.google.com/maps?q=${s.lat},${s.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 text-xs"
                    >
                      <MapPin size={12} />
                      {s.lat.toFixed(5)}, {s.lng.toFixed(5)}
                      <ExternalLink size={11} />
                    </a>
                    {s.address && (
                      <div className="text-xs text-neutral-500 mt-1 max-w-xs">{s.address}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <PersonCell id={s.submitted_by} person={s.person} />
                    {s.attributionUnavailable && <p className="text-xs text-ink-muted">{t('panel_view.not_available')}</p>}
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                        s.submitter_role === 'driver'
                          ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                          : 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300'
                      }`}
                    >
                      {labelFor(t, SUBMITTER_ROLE_LABEL, s.submitter_role)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-neutral-500">
                    {formatAdminDate(s.created_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {s.status === 'pending' ? (
                      canAct ? (
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => { setRejectReason(''); setRejectTarget(s); }}
                            disabled={actingId === s.id}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-600 text-red-700 hover:bg-red-50 dark:border-red-500 dark:text-red-400 dark:hover:bg-red-900/20 disabled:opacity-40 text-xs font-semibold"
                          >
                            <X size={14} />
                            {t('poi_submissions.reject')}
                          </button>
                          <button
                            onClick={() => setApproveTarget(s)}
                            disabled={actingId === s.id}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-green-700 hover:bg-green-800 disabled:opacity-40 text-white text-xs font-semibold"
                          >
                            <Check size={14} />
                            {t('poi_submissions.approve')}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-neutral-500">
                          {t('panel_view.submission_pending', { defaultValue: 'Pendiente' })}
                        </span>
                      )
                    ) : s.status === 'approved' ? (
                      <span className="text-xs text-green-700 dark:text-green-400">
                        ✓ Aprobado{s.promoted_poi_id ? ` (lugar #${s.promoted_poi_id})` : ''}
                      </span>
                    ) : s.status === 'rejected' ? (
                      <span className="text-xs text-red-600 dark:text-red-400">✗ Rechazado</span>
                    ) : (
                      <span className="text-xs text-neutral-500">{labelFor(t, POI_SUBMISSION_STATUS_LABEL, s.status)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AdminConfirmModal
        open={approveTarget !== null}
        title={t('poi_submissions.approve_title')}
        message={t('poi_submissions.approve_message', { name: approveTarget?.name ?? '' })}
        confirmLabel={t('poi_submissions.approve')}
        onConfirm={() => approveTarget && handleApprove(approveTarget.id)}
        onCancel={closeApprove}
      />
      <AdminConfirmModal
        open={rejectTarget !== null}
        title={t('poi_submissions.reject_title')}
        message={t('poi_submissions.reject_message', { name: rejectTarget?.name ?? '' })}
        confirmLabel={t('poi_submissions.reject')}
        variant="danger"
        inputValue={rejectReason}
        onInputChange={setRejectReason}
        inputPlaceholder={t('poi_submissions.reject_reason')}
        confirmDisabled={!rejectReason.trim()}
        onConfirm={() => rejectTarget && handleReject(rejectTarget.id, rejectReason)}
        onCancel={closeReject}
      />
    </div>
  );
}
