'use client';

import { useCallback, useState } from 'react';
import { MapPin, Check, X, ExternalLink } from 'lucide-react';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { PersonCell } from '@/components/data/PersonCell';
import { useRecordSection } from '@/hooks/useRecordSection';
import { getSupabaseClient, poiService, type PoiSubmission as Submission } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { usePanelCan } from '@/lib/usePanelCan';
import { formatAdminDate } from '@/lib/formatDate';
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
        showToast('error', t('poi_suggestions_page.toast_failed', { reason: result.error }));
      } else {
        showToast('success', t('poi_suggestions_page.toast_approved', { id: result.promoted_poi_id }));
        load();
      }
    } catch (e) {
      showToast('error', t('poi_suggestions_page.toast_failed', { reason: getErrorMessage(e) }));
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
        showToast('error', t('poi_suggestions_page.toast_failed', { reason: result.error }));
      } else {
        showToast('success', t('poi_suggestions_page.toast_rejected'));
        load();
      }
    } catch (e) {
      showToast('error', t('poi_suggestions_page.toast_failed', { reason: getErrorMessage(e) }));
    } finally {
      setActingId(null);
    }
  };

  const tabs: StatusTab<StatusFilter>[] = [
    { id: 'pending', label: t('poi_suggestions_page.tab_pending') },
    { id: 'approved', label: t('poi_suggestions_page.tab_approved') },
    { id: 'rejected', label: t('poi_suggestions_page.tab_rejected') },
    { id: 'all', label: t('poi_suggestions_page.tab_all') },
  ];

  const columns: DataColumn<Submission>[] = [
    {
      id: 'name',
      header: t('poi_suggestions_page.col_name'),
      primary: true,
      cell: (s) => (
        <div className="min-w-0">
          <div className="font-medium text-ink">{s.name}</div>
          {s.notes && <div className="mt-1 text-xs text-ink-muted">{t('poi_suggestions_page.note', { note: s.notes })}</div>}
          {s.rejection_reason && (
            <div className="mt-1 text-xs text-red-700 dark:text-red-400">{t('poi_suggestions_page.rejection', { reason: s.rejection_reason })}</div>
          )}
        </div>
      ),
    },
    {
      id: 'category',
      header: t('poi_suggestions_page.col_category'),
      secondary: true,
      cell: (s) => <span className="text-ink-muted">{labelFor(t, POI_CATEGORY_LABEL, s.tricigo_category)}</span>,
    },
    {
      id: 'location',
      header: t('poi_suggestions_page.col_location'),
      hideBelow: 'md',
      cell: (s) => (
        <div>
          <a
            href={`https://www.google.com/maps?q=${s.lat},${s.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-xs text-primary-700 hover:underline dark:text-primary-400"
          >
            <MapPin size={12} aria-hidden="true" />
            {s.lat.toFixed(5)}, {s.lng.toFixed(5)}
            <ExternalLink size={11} aria-hidden="true" />
          </a>
          {s.address && <div className="mt-1 max-w-xs text-xs text-ink-muted">{s.address}</div>}
        </div>
      ),
    },
    {
      id: 'by',
      header: t('poi_suggestions_page.col_by'),
      cell: (s) => (
        <div className="flex flex-col items-start gap-1">
          <PersonCell id={s.submitted_by} person={s.person} />
          {s.attributionUnavailable && <p className="text-xs text-ink-muted">{t('panel_view.not_available')}</p>}
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              s.submitter_role === 'driver'
                ? 'bg-sky-500/10 text-sky-700 dark:text-sky-400'
                : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {labelFor(t, SUBMITTER_ROLE_LABEL, s.submitter_role)}
          </span>
        </div>
      ),
    },
    {
      id: 'date',
      header: t('poi_suggestions_page.col_date'),
      // TG-155: the table starts at md, so the date stays from md up (phone cards show it below md).
      cell: (s) => <span className="text-xs text-ink-muted">{formatAdminDate(s.created_at)}</span>,
    },
    {
      id: 'action',
      header: t('poi_suggestions_page.col_action'),
      align: 'right',
      cell: (s) =>
        s.status === 'pending' ? (
          canAct ? (
            <div className="flex flex-wrap justify-end gap-2">
              <button
                onClick={() => { setRejectReason(''); setRejectTarget(s); }}
                disabled={actingId === s.id}
                className="inline-flex items-center gap-1 rounded-lg border border-red-600 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-red-500 dark:text-red-400 dark:hover:bg-red-900/20"
              >
                <X size={14} />
                {t('poi_submissions.reject')}
              </button>
              <button
                onClick={() => setApproveTarget(s)}
                disabled={actingId === s.id}
                className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-800 disabled:opacity-40"
              >
                <Check size={14} />
                {t('poi_submissions.approve')}
              </button>
            </div>
          ) : (
            <span className="text-xs text-ink-muted">{t('panel_view.submission_pending', { defaultValue: 'Pendiente' })}</span>
          )
        ) : s.status === 'approved' ? (
          <span className="text-xs text-emerald-700 dark:text-emerald-400">
            {s.promoted_poi_id ? t('poi_suggestions_page.approved_as', { id: s.promoted_poi_id }) : t('poi_suggestions_page.approved')}
          </span>
        ) : s.status === 'rejected' ? (
          <span className="text-xs text-red-700 dark:text-red-400">{t('poi_suggestions_page.rejected')}</span>
        ) : (
          <span className="text-xs text-ink-muted">{labelFor(t, POI_SUBMISSION_STATUS_LABEL, s.status)}</span>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
          {t('poi_suggestions_page.eyebrow')}
        </p>
        <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
          {t('poi_suggestions_page.title')}
        </h1>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">{t('poi_suggestions_page.description')}</p>
      </div>

      <FilterBar<StatusFilter> tabs={tabs} activeTab={status} onTabChange={setStatus} />

      <DataTable<Submission>
        columns={columns}
        rows={submissions}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={load}
        empty={{
          icon: MapPin,
          title: t(`poi_suggestions_page.empty_${status}`),
          body: t('poi_suggestions_page.empty_body'),
          // #1566: an empty tab offers the whole list.
          action: status === 'all' ? undefined : { label: t('poi_submissions.view_all'), onClick: () => setStatus('all') },
        }}
      />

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
