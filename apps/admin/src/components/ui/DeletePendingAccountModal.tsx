'use client';

import { useEffect, useState } from 'react';
import { adminService } from '@tricigo/api';
import type { PendingAccountDeletability } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';

function formatCurrency(amount: number): string {
  return `${Math.round(amount).toLocaleString('es-CU')} TRC`;
}

interface DeletePendingAccountModalProps {
  open: boolean;
  /** users.id of the account to delete (for a driver, driver_profiles.user_id) */
  userId: string;
  /** Display name shown in the summary */
  userName: string;
  onClose: () => void;
  /** Called after a successful deletion — parent decides navigation. */
  onDeleted: () => void;
}

/**
 * Shared "Eliminar cuenta pendiente" flow. Runs the server-side dry-run check
 * (blockers) when it opens, shows the account summary, and only enables the
 * confirm button when the account is safe to delete. Reused by the user detail
 * page and the driver detail page's Acciones menu. All the real gating lives in
 * the `admin-delete-pending-account` Edge Function — this is just the UI.
 */
export function DeletePendingAccountModal({
  open,
  userId,
  userName,
  onClose,
  onDeleted,
}: DeletePendingAccountModalProps) {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const [checking, setChecking] = useState(false);
  const [deletability, setDeletability] = useState<PendingAccountDeletability | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open || !userId) return;
    let cancelled = false;
    setDeletability(null);
    setReason('');
    setChecking(true);
    (async () => {
      try {
        const result = await adminService.checkPendingAccountDeletable(userId);
        if (!cancelled) setDeletability(result);
      } catch (err) {
        if (!cancelled) {
          showToast('error', getErrorMessage(err));
          onClose();
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, userId]);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await adminService.deletePendingAccount(userId, reason || undefined);
      showToast('success', t('users.delete_account_success'));
      onDeleted();
    } catch (err) {
      // The server re-checks the safety gate; surface its blockers if it refused.
      const blockers = (err as { blockers?: string[] }).blockers;
      if (blockers?.length) {
        setDeletability((prev) => (prev ? { ...prev, deletable: false, blockers } : prev));
      } else {
        showToast('error', getErrorMessage(err));
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminDialog
      open={open}
      title={t('users.delete_account_title')}
      description={t('users.delete_account_desc')}
      onClose={onClose}
      busy={deleting}
      actions={
        <>
          <DialogButton onClick={onClose} disabled={deleting}>{t('common.cancel')}</DialogButton>
          {deletability?.deletable && (
            <DialogButton tone="danger" onClick={handleDelete} disabled={deleting}>
              {deleting ? t('common.processing') : t('users.delete_account_confirm')}
            </DialogButton>
          )}
        </>
      }
    >
      {/* Live: the answer of the check arrives after the window opened. */}
      <div aria-live="polite">
        {checking ? (
          <p className="py-4 text-sm text-ink-subtle">{t('users.delete_account_checking')}</p>
        ) : deletability ? (
          <>
            <div className="mb-3 space-y-1 rounded-lg bg-surface-sunken p-3">
              <p className="text-sm font-medium text-ink">{userName}</p>
              <p className="text-xs text-ink-muted">
                {t('users.delete_account_summary_rides', {
                  customer: deletability.summary.rides_as_customer,
                  driver: deletability.summary.rides_as_driver,
                })}
              </p>
              <p className="text-xs text-ink-muted">
                {t('users.delete_account_summary_balance', {
                  balance: formatCurrency(deletability.summary.wallet_balance_total),
                })}
              </p>
            </div>
            {deletability.deletable ? (
              <p className="rounded-lg bg-green-500/10 px-3 py-2 text-sm text-green-700 dark:text-green-400">
                {t('users.delete_account_deletable')}
              </p>
            ) : (
              <div className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">
                <p className="mb-1 font-medium">{t('users.delete_account_not_deletable')}</p>
                <ul className="list-inside list-disc space-y-0.5">
                  {deletability.blockers.map((b) => (
                    <li key={b}>{t(`users.delete_blocker_${b}`, { defaultValue: b })}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : null}
      </div>

      {deletability?.deletable && (
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('users.delete_account_reason_ph')}
          aria-label={t('users.delete_account_reason_ph')}
          className="mt-4 min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-subtle sm:text-sm"
        />
      )}
    </AdminDialog>
  );
}
