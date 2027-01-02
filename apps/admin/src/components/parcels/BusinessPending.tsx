'use client';

// What a pilot business has not paid, on /businesses/[id] (00873, TG-447): the waits at its door and the part of a
// return its balance did not cover. Its own admins pay it; a super admin changes how much it may owe.

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { ReceiptText } from 'lucide-react';
import { AppError, businessParcelService, businessService, type BusinessPending as Pending } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { useToast } from '@/components/ui/AdminToast';
import { DialogField } from '@/components/ui/DialogField';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { useRecordSection } from '@/hooks/useRecordSection';
import { isReasonValid } from '@/lib/actionReason';
import { formatAdminDate } from '@/lib/formatDate';

/** The server takes up to this (00873). */
const MOST_CUP = 1_000_000;

export function BusinessPending({ accountId }: { accountId: string }) {
  const { t } = useTranslation('admin');
  const { isSuperAdmin } = useIsSuperAdmin();
  const read = useCallback(async () => {
    if (!await businessService.isPilot(accountId)) return null;
    return businessParcelService.getPending(accountId).catch((err: unknown) => {
      // Not on the server yet: there is nothing to owe.
      if (err instanceof AppError && err.code === 'BUSINESS_UNAVAILABLE') return null;
      throw err;
    });
  }, [accountId]);
  const section = useRecordSection(accountId, read);
  const [changing, setChanging] = useState(false);
  const pending = section.data;
  // Read again, it stays where it was.
  const shown = useRef(false);
  if (pending || section.unavailable) shown.current = true;
  if (section.loading ? !shown.current : pending === null) return null;

  const columns: DataColumn<Pending['lines'][number]>[] = [
    { id: 'kind', header: t('parcels.line_kind'), cell: (line) => <Link className="underline underline-offset-2" href={`/rides/${line.ride_id}`}>{t(`parcels.line_${line.kind}`)}</Link>, primary: true },
    { id: 'date', header: t('common.date'), cell: (line) => formatAdminDate(line.created_at), secondary: true },
    { id: 'left', header: t('parcels.line_left'), cell: (line) => formatCUP(line.amount_cup - line.paid_cup) },
  ];
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-ink-muted">{t('parcels.pending_title')}</h3>
        {pending && isSuperAdmin && (
          <button type="button" onClick={() => setChanging(true)} className="min-h-11 rounded-lg border border-line-strong bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-surface-sunken">{t('parcels.change_limit')}</button>
        )}
      </div>
      {pending && (
        <>
          <dl className="mb-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(9rem,30%)),1fr))] gap-3">
            {([['pending_owed', pending.owed_cup], ['pending_committed', pending.committed_cup], ['limit', pending.limit_cup]] as const).map(([key, cup]) => (
              <div key={key} className="admin-card p-4"><dt className="text-12 text-ink-muted">{t(`parcels.${key}`)}</dt><dd className="text-lg font-semibold text-ink">{formatCUP(cup)}</dd></div>
            ))}
          </dl>
          {pending.blocked && <p className="mb-3 text-sm font-medium text-red-700 dark:text-red-400">{t('parcels.pending_blocked')}</p>}
        </>
      )}
      <DataTable
        columns={columns}
        rows={pending?.lines ?? []}
        keyField="ride_id"
        loading={section.loading}
        error={section.unavailable ? t('parcels.pending_failed') : null}
        onRetry={section.retry}
        empty={{ icon: ReceiptText, title: t('parcels.pending_none') }}
        density="dense"
      />
      {pending && changing && <LimitDialog accountId={accountId} limit={pending.limit_cup} onClose={() => setChanging(false)} onChanged={section.retry} />}
    </section>
  );
}

function LimitDialog({ accountId, limit, onClose, onChanged }: { accountId: string; limit: number; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const [amount, setAmount] = useState(String(limit));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const cup = /^\d{1,7}$/.test(amount.trim()) ? Number(amount) : null;
  const valid = cup !== null && cup <= MOST_CUP;
  const save = async () => {
    if (busy || !valid || !isReasonValid(reason)) return;
    setBusy(true);
    setRefusal(null);
    try {
      await businessParcelService.ops.setPendingLimit(accountId, cup, reason.trim());
      showToast('success', t('parcels.limit_saved'));
      onClose();
      onChanged();
    } catch (err) {
      // Sent again it is the same limit, so an answer that was lost does no harm.
      setRefusal(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AdminDialog
      open
      title={t('parcels.change_limit')}
      description={t('parcels.limit_text')}
      onClose={onClose}
      busy={busy}
      actions={
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t('common.cancel')}</DialogButton>
          <DialogButton tone="primary" onClick={() => { void save(); }} disabled={busy || !valid || cup === limit || !isReasonValid(reason)}>{t('parcels.limit_confirm')}</DialogButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <DialogField label={t('parcels.limit_cup')} inputMode="numeric" value={amount} onChange={setAmount} disabled={busy} error={valid ? undefined : t('parcels.limit_invalid')} />
        <DialogField label={t('parcels.reason')} hint={t('parcels.reason_hint')} value={reason} onChange={setReason} maxLength={500} disabled={busy} />
        {refusal && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{refusal}</p>}
      </div>
    </AdminDialog>
  );
}
