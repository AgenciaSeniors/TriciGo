'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { RecordRides } from '@/components/panel/RecordRides';
import { RecordWalletEntries } from '@/components/panel/RecordWalletEntries';
import { adminService, reviewService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import type { User, UserLevel, ReviewTagSummaryItem } from '@tricigo/types';
import { getErrorMessage } from '@tricigo/utils';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';
import { personLabel } from '@/components/data/PersonCell';
import { useOncePerWindow } from '@/hooks/useOncePerWindow';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { isReasonValid } from '@/lib/actionReason';
import { formatAdminDate } from '@/lib/formatDate';
import { USER_LEVEL_LABEL, USER_ROLE_LABEL, labelFor } from '@/lib/labels';
import { notifySupportRidesChanged } from '@/lib/supportRides';
import { usePanelCan } from '@/lib/usePanelCan';
import { isPanelRole } from '@tricigo/utils/adminPanelAccess';
import { DriverProfileLink, UserDetailReadOnly } from '@/components/panel/UserDetailReadOnly';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { AccountHistoryCard, AccountStoppedNotice, lastDecision, useAccountHistory } from '@/components/accounts/AccountHistory';
import { OpenRidesNotice, useOpenRides } from '@/components/accounts/OpenRides';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { ActionsMenu } from '@/components/ui/ActionsMenu';
import { Ban, Trash2 } from 'lucide-react';
import { AdjustWalletModal, type WalletAccountType } from '@/components/ui/AdjustWalletModal';
import { DeletePendingAccountModal } from '@/components/ui/DeletePendingAccountModal';

/**
 * Stored as the cancellation reason when a block also cancels the rider's search. The rider can read
 * that field, so it never carries the reason support wrote for the block.
 */
const BLOCK_CANCEL_REASON = 'Cancelado por soporte';

type UserDetail = Awaited<ReturnType<typeof adminService.getUserDetail>>;

const levelBadgeClasses: Record<UserLevel, string> = {
  bronce: 'bg-amber-100 text-amber-800',
  plata: 'bg-surface-sunken text-ink-muted',
  oro: 'bg-yellow-100 text-yellow-800',
  platino: 'bg-teal-100 text-teal-800',
  diamante: 'bg-violet-100 text-violet-800',
};

const LANG_KEY: Record<string, string> = {
  es: 'users.lang_es',
  en: 'users.lang_en',
};

const roleBadgeClasses: Record<string, string> = {
  customer: 'bg-blue-50 text-blue-700',
  driver: 'bg-amber-50 text-amber-700',
  admin: 'bg-purple-50 text-purple-700',
  super_admin: 'bg-red-50 text-red-700',
  marketing: 'bg-violet-50 text-violet-700',
  operator: 'bg-teal-50 text-teal-700',
};

function formatCurrency(amount: number): string {
  return `${Math.round(amount).toLocaleString('es-CU')} TRC`;
}

function AdminUserDetailPage() {
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const { showToast } = useToast();
  const { id } = useParams<{ id: string }>();
  // The level override is super_admin only (00629); the server refuses it too.
  const { isSuperAdmin } = useIsSuperAdmin();
  const router = useRouter();
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [levelUpdating, setLevelUpdating] = useState(false);
  const [selectedLevel, setSelectedLevel] = useState<UserLevel>('bronce');
  // Block and unblock share the dialog: both need a reason (TG-139).
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [cancelRides, setCancelRides] = useState(false);
  const [blockReason, setBlockReason] = useState('');
  const [blockUpdating, setBlockUpdating] = useState(false);
  const [topTags, setTopTags] = useState<ReviewTagSummaryItem[]>([]);
  const [confirmModal, setConfirmModal] = useState<{open: boolean; action: () => void; title: string; message: string}>({open: false, action: () => {}, title: '', message: ''});
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletAdjusting, setWalletAdjusting] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const history = useAccountHistory(id);
  const openRides = useOpenRides(id, blockModalOpen && detail?.user.is_active === true);
  const riderRides = openRides.state === 'ready' ? openRides.rides.filter((r) => r.role === 'rider') : [];

  const blockReasonRef = useRef<HTMLTextAreaElement>(null);
  const openBlockModal = () => {
    setBlockReason('');
    setCancelRides(false);
    setBlockModalOpen(true);
  };
  const closeBlockModal = () => { setBlockModalOpen(false); setBlockReason(''); };

  const adjustOnce = useOncePerWindow(walletModalOpen, `adjust:${id}`);
  const handleAdjustWallet = async (args: { accountType: WalletAccountType; amountCup: number; reason: string }) => {
    if (!id) return;
    setWalletAdjusting(true);
    try {
      const result = await adjustOnce((requestId) => adminService.adjustWallet(id, args.accountType, args.amountCup, args.reason, requestId));
      const balance = formatCurrency(result.new_balance);
      showToast('success', result.repeated
        ? t('admin_ops.adjust_repeated', { balance })
        : t('admin_ops.adjust_success', { balance, defaultValue: 'Saldo ajustado. Nuevo balance: {{balance}}' }));
      setWalletModalOpen(false);
      // The new balance. Not waited for: the window can be opened again meanwhile.
      refreshDetail().catch((err) => showToast('error', getErrorMessage(err)));
    } catch (err) {
      showToast('error', getErrorMessage(err));
      // It may be done all the same: what is behind the window has to be the balance of now.
      refreshDetail().catch(() => {});
    } finally {
      setWalletAdjusting(false);
    }
  };

  // Only the newest read writes the page: one that left before a block and
  // answers after it would show the account active again.
  const beginRead = useRequestGuard();
  const refreshDetail = async () => {
    const isLatest = beginRead();
    const data = await adminService.getUserDetail(id);
    if (isLatest()) setDetail(data);
  };

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const isLatest = beginRead();

    async function load() {
      try {
        const [data, reviewSummary] = await Promise.all([
          adminService.getUserDetail(id),
          reviewService.getReviewSummary(id).catch(() => null),
        ]);
        if (!cancelled) {
          if (isLatest()) {
            setDetail(data);
            setSelectedLevel(data.user.level ?? 'bronce');
          }
          if (reviewSummary?.top_tags) setTopTags(reviewSummary.top_tags);
        }
      } catch (err) {
        if (!cancelled) showToast('error', getErrorMessage(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleLevelChange = async () => {
    if (!id || !detail || selectedLevel === detail.user.level) return;
    setConfirmModal({open: true, title: t('users.change_level'), message: `${detail.user.level} → ${selectedLevel}`, action: async () => {
      setConfirmModal(prev => ({...prev, open: false}));
      setLevelUpdating(true);
      try {
        await adminService.updateUserLevel(id, selectedLevel);
        setDetail((prev) =>
          prev
            ? { ...prev, user: { ...prev.user, level: selectedLevel } }
            : null,
        );
        refreshDetail().catch(() => {});
        showToast('success', t('users.level_updated', { defaultValue: 'Nivel actualizado' }));
      } catch (err) {
        // Revert the select so the UI doesn't claim a level that didn't save.
        setSelectedLevel(detail.user.level ?? 'bronce');
        showToast('error', getErrorMessage(err));
      } finally {
        setLevelUpdating(false);
      }
    }});
  };

  const handleToggleActive = async () => {
    if (!id || !detail || blockUpdating) return;
    const newActive = !detail.user.is_active;
    if (!isReasonValid(blockReason)) return;
    const toCancel = !newActive && cancelRides ? riderRides : [];
    setBlockUpdating(true);
    try {
      // admin_set_user_active (00629; operators too since 00673) bans the login, closes the
      // sessions, takes a driver offline and writes the audit row under the caller.
      await adminService.toggleUserActive(id, newActive, blockReason);
      history.reload();
      // After the block, so the person cannot ask for another ride in between. A ride that could not
      // be canceled does not undo the block: support is told to finish it from Asistir.
      const canceled = await Promise.allSettled(toCancel.map((r) => adminService.cancelRide(r.id, BLOCK_CANCEL_REASON)));
      if (toCancel.length > 0) notifySupportRidesChanged();
      closeBlockModal();
      // With the dialog closed: it asks to block or to unblock by this flag.
      setDetail((prev) =>
        prev
          ? { ...prev, user: { ...prev.user, is_active: newActive } }
          : null,
      );
      refreshDetail().catch(() => {});
      // Closed by someone else since the dialog opened: there is nothing left to cancel.
      const alreadyClosed = (r: PromiseSettledResult<unknown>) =>
        r.status === 'rejected' && r.reason instanceof Error && r.reason.message === 'ride_already_closed';
      if (canceled.some((r) => r.status === 'rejected' && !alreadyClosed(r))) {
        showToast('warning', t('users.blocked_ride_not_canceled'), 10000);
      } else {
        showToast('success', newActive
          ? t('users.user_unblocked')
          : t(canceled.some((r) => r.status === 'fulfilled') ? 'users.user_blocked_ride_canceled'
            : canceled.length > 0 ? 'users.user_blocked_ride_closed'
            : 'users.user_blocked'));
      }
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setBlockUpdating(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-ink-subtle">{t('common.loading')}</p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-ink-subtle">{t('users.user_not_found')}</p>
      </div>
    );
  }

  const { user, wallet, driverWallet, transfers, penalties } = detail;
  const blockedBy = lastDecision(history.entries, 'block_user');
  const currentLevel = (user.level ?? 'bronce') as UserLevel;
  const canBlock = can('users.block') && (!isPanelRole(user.role) || isSuperAdmin);

  return (
    <div className="max-w-4xl">
      <AdminBreadcrumb items={[{ label: 'Usuarios', href: '/users' }, { label: personLabel(user.id, user) }]} />

      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold">{personLabel(user.id, user)}</h1>
          <DriverProfileLink userId={user.id} />
          <div className="flex items-center gap-2 mt-2">
            <span
              className={`inline-block px-3 py-1 rounded-full text-sm font-medium ${
                roleBadgeClasses[user.role] ?? 'bg-surface-sunken text-ink-muted'
              }`}
            >
              {labelFor(t, USER_ROLE_LABEL, user.role)}
            </span>
            <span
              className={`inline-block px-3 py-1 rounded-full text-sm font-medium ${levelBadgeClasses[currentLevel]}`}
            >
              {labelFor(t, USER_LEVEL_LABEL, currentLevel)}
            </span>
            <span
              className={`inline-block px-3 py-1 rounded-full text-sm font-medium ${
                user.is_active
                  ? 'bg-green-50 text-green-700'
                  : 'bg-red-500/10 text-red-700 dark:text-red-400'
              }`}
            >
              {user.is_active ? t('common.active') : t('users.status_blocked')}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {can('money.act') && (
            <button
              onClick={() => setWalletModalOpen(true)}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 transition-colors"
            >
              {t('admin_ops.adjust_wallet_btn', { defaultValue: 'Ajustar saldo TC' })}
            </button>
          )}
          {/* Passengers and drivers; a team account needs a super admin (00673, as the server checks).
              Unblocking destroys nothing, so it stays visible; blocking and deleting live in their
              own menu, apart from the wallet button (TG-140). */}
          {canBlock && !user.is_active && (
            <button
              onClick={openBlockModal}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-green-700 text-white hover:bg-green-800 transition-colors"
            >
              {t('users.unblock_user')}
            </button>
          )}
          <ActionsMenu
            label={t('common.more_actions')}
            items={[
              ...(canBlock && user.is_active
                ? [{ key: 'block', label: t('users.block_user'), icon: <Ban size={14} />, tone: 'danger' as const, onSelect: openBlockModal }]
                : []),
              ...(can('accounts.delete_pending') && !isPanelRole(user.role)
                ? [{ key: 'delete', label: t('users.delete_account_btn'), icon: <Trash2 size={14} />, tone: 'danger' as const, onSelect: () => setDeleteModalOpen(true) }]
                : []),
            ]}
          />
        </div>
      </div>

      {!user.is_active && (
        <AccountStoppedNotice
          title={t('users.blocked_notice')}
          at={blockedBy?.created_at}
          by={blockedBy?.actor_name}
          reason={blockedBy?.reason}
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
        {/* Personal Info */}
        <div className="bg-surface-elevated rounded-xl shadow-sm border border-line p-6">
          <h2 className="text-lg font-bold mb-4">{t('users.personal_info')}</h2>
          <dl className="space-y-3">
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_name')}</dt>
              <dd className="text-sm font-medium">{personLabel(user.id, user)}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_phone')}</dt>
              <dd className="text-sm font-medium">{user.phone}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_email')}</dt>
              <dd className="text-sm font-medium">{user.email || '—'}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_language')}</dt>
              <dd className="text-sm font-medium">{LANG_KEY[user.preferred_language] ? t(LANG_KEY[user.preferred_language]!) : user.preferred_language}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_registered')}</dt>
              <dd className="text-sm font-medium">{formatAdminDate(user.created_at)}</dd>
            </div>
          </dl>
        </div>

        {/* Stats & Level */}
        <div className="bg-surface-elevated rounded-xl shadow-sm border border-line p-6">
          <h2 className="text-lg font-bold mb-4">{t('users.stats_section')}</h2>
          <dl className="space-y-3">
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_current_level')}</dt>
              <dd>
                <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-medium ${levelBadgeClasses[currentLevel]}`}>
                  {labelFor(t, USER_LEVEL_LABEL, currentLevel)}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_completed_rides')}</dt>
              <dd className="text-sm font-medium">{user.total_rides ?? 0}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_total_spent')}</dt>
              <dd className="text-sm font-medium">{t('panel_view.not_available')}</dd>
            </div>
            <div>
              <dt className="text-sm text-ink-muted">{t('users.label_cancellations')}</dt>
              <dd className="text-sm font-medium">{user.cancellation_count ?? 0}</dd>
            </div>
            {topTags.length > 0 && (
              <div>
                <dt className="text-sm text-ink-muted mb-1">{t('users.top_review_tags')}</dt>
                <dd className="flex flex-wrap gap-1">
                  {topTags.slice(0, 5).map((tag) => (
                    <span
                      key={tag.tag_key}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-sunken text-xs text-ink-muted"
                    >
                      {t(`drivers.tag_${tag.tag_key}`, { defaultValue: tag.tag_key })}
                      <span className="text-ink-subtle">({tag.count})</span>
                    </span>
                  ))}
                </dd>
              </div>
            )}
          </dl>

          {/* Level override */}
          <div className="mt-6 pt-4 border-t border-line">
            <p className="text-sm font-semibold text-ink mb-2">{t('users.change_level')}</p>
            <div className="flex items-center gap-2">
              <select
                value={selectedLevel}
                onChange={(e) => setSelectedLevel(e.target.value as UserLevel)}
                disabled={!isSuperAdmin}
                aria-label={t('users.change_level')}
                className="border border-line bg-surface text-ink rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-primary-500 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <option value="bronce">{t('users.level_bronze')}</option>
                <option value="plata">{t('users.level_silver')}</option>
                <option value="oro">{t('users.level_gold')}</option>
                <option value="platino">{t('users.level_platinum')}</option>
                <option value="diamante">{t('users.level_diamond')}</option>
              </select>
              <button
                onClick={handleLevelChange}
                disabled={!isSuperAdmin || levelUpdating || selectedLevel === currentLevel}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {levelUpdating ? t('common.saving') : t('common.save')}
              </button>
            </div>
            {!isSuperAdmin && (
              <p className="mt-2 text-xs text-ink-subtle">{t('users.level_super_admin_only')}</p>
            )}
          </div>
        </div>
      </div>

      {/* Wallet */}
      <div className="bg-surface-elevated rounded-xl shadow-sm border border-line p-6 mb-8">
        <h2 className="text-lg font-bold mb-4">{t('users.wallet_section')}</h2>
        {wallet ? (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div className="bg-surface-sunken rounded-lg p-4">
              <p className="text-xs text-ink-muted mb-1">{t('users.label_available_balance')}</p>
              <p className="text-lg font-bold text-primary-500">{formatCurrency(wallet.balance)}</p>
            </div>
            <div className="bg-surface-sunken rounded-lg p-4">
              <p className="text-xs text-ink-muted mb-1">{t('users.label_held_balance')}</p>
              <p className="text-lg font-bold text-ink">{formatCurrency(wallet.held_balance)}</p>
            </div>
            <div className="bg-surface-sunken rounded-lg p-4">
              <p className="text-xs text-ink-muted mb-1">{t('users.label_wallet_status')}</p>
              <p className={`text-lg font-bold ${wallet.is_active ? 'text-green-700 dark:text-green-600' : 'text-red-600'}`}>
                {wallet.is_active ? t('users.wallet_active') : t('users.wallet_inactive')}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink-subtle">{t('users.no_wallet')}</p>
        )}

        {/* Driver work wallet (tricicoin) — shown for drivers so a TC top-up
            via "Ajustar saldo TC" is visible (customer_cash above is the rider
            balance; the live work wallet is a separate account). */}
        {user.role === 'driver' && driverWallet && (
          <div className="mt-4 pt-4 border-t border-line">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-2">
              {t('users.work_wallet', { defaultValue: 'Saldo de trabajo (TC)' })}
            </p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
              <div className="bg-surface-sunken rounded-lg p-4">
                <p className="text-xs text-ink-muted mb-1">{t('users.label_available_balance')}</p>
                <p className="text-lg font-bold text-primary-500">{formatCurrency(driverWallet.balance)}</p>
              </div>
              <div className="bg-surface-sunken rounded-lg p-4">
                <p className="text-xs text-ink-muted mb-1">{t('users.label_held_balance')}</p>
                <p className="text-lg font-bold text-ink">{formatCurrency(driverWallet.held_balance)}</p>
              </div>
              <div className="bg-surface-sunken rounded-lg p-4">
                <p className="text-xs text-ink-muted mb-1">{t('users.label_wallet_status')}</p>
                <p className={`text-lg font-bold ${driverWallet.is_frozen ? 'text-red-600' : 'text-green-700 dark:text-green-600'}`}>
                  {driverWallet.is_frozen
                    ? t('users.wallet_frozen', { defaultValue: 'Congelada' })
                    : t('users.wallet_active')}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Transfers */}
      <div className="bg-surface-elevated rounded-xl shadow-sm border border-line p-6">
        <h2 className="text-lg font-bold mb-4">{t('users.transfers_section')}</h2>
        {transfers.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_date')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_type')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_amount')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_note')}</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((tx) => {
                  const isSender = tx.from_user_id === id;
                  return (
                    <tr key={tx.id} className="border-b border-line">
                      <td className="px-4 py-3 text-sm text-ink-muted">
                        {formatAdminDate(tx.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
                            isSender
                              ? 'bg-red-50 text-red-700'
                              : 'bg-green-50 text-green-700'
                          }`}
                        >
                          {isSender ? t('users.transfer_sent') : t('users.transfer_received')}
                        </span>
                      </td>
                      <td className={`px-4 py-3 text-sm font-medium ${isSender ? 'text-red-600' : 'text-green-700 dark:text-green-600'}`}>
                        {isSender ? '-' : '+'}{formatCurrency(tx.amount)}
                      </td>
                      <td className="px-4 py-3 text-sm text-ink-muted">
                        {tx.note || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-ink-subtle">{t('users.no_transfers')}</p>
        )}
      </div>

      {/* Cancellation Penalties */}
      {penalties.length > 0 && (
        <div className="bg-surface-elevated rounded-xl shadow-sm border border-line p-6 mt-8">
          <h2 className="text-lg font-bold mb-4">{t('users.penalties_section')}</h2>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-line">
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_date')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_amount')}</th>
                  <th className="text-left px-4 py-3 text-xs font-semibold text-ink-muted">{t('users.col_reason')}</th>
                </tr>
              </thead>
              <tbody>
                {penalties.map((p) => (
                  <tr key={p.id} className="border-b border-line">
                    <td className="px-4 py-3 text-sm text-ink-muted">
                      {formatAdminDate(p.created_at)}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-red-600">
                      {p.amount > 0 ? `-${formatCurrency(p.amount)}` : t('users.no_charge')}
                    </td>
                    <td className="px-4 py-3 text-sm text-ink-muted">
                      {p.reason || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AccountHistoryCard entries={history.entries} className="mt-8" />

      <RecordRides id={user.id} refreshKey={detail} />
      <RecordWalletEntries userId={user.id} driver={user.role === 'driver'} refreshKey={detail} />

      <AdminConfirmModal
        open={confirmModal.open}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.action}
        onCancel={() => setConfirmModal(prev => ({...prev, open: false}))}
      />

      {/* Adjust Wallet Modal */}
      <AdjustWalletModal
        open={walletModalOpen}
        userName={personLabel(user.id, user)}
        isDriver={user.role === 'driver'}
        loading={walletAdjusting}
        onCancel={() => setWalletModalOpen(false)}
        onConfirm={handleAdjustWallet}
      />

      {/* Delete Pending Account Modal */}
      <DeletePendingAccountModal
        open={deleteModalOpen}
        userId={id}
        userName={personLabel(user.id, user)}
        onClose={() => setDeleteModalOpen(false)}
        onDeleted={() => { setDeleteModalOpen(false); router.push('/users'); }}
      />

      {/* Block / unblock modal */}
      <AdminDialog
        open={blockModalOpen}
        title={t(user.is_active ? 'users.block_user' : 'users.unblock_user')}
        description={t(user.is_active ? 'users.block_confirm' : 'users.unblock_confirm')}
        onClose={closeBlockModal}
        busy={blockUpdating}
        initialFocus={blockReasonRef}
        actions={
          <>
            <DialogButton onClick={closeBlockModal} disabled={blockUpdating}>{t('common.cancel')}</DialogButton>
            <DialogButton
              tone={user.is_active ? 'danger' : 'primary'}
              onClick={handleToggleActive}
              disabled={blockUpdating || !isReasonValid(blockReason)}
            >
              {blockUpdating ? t('common.processing') : t('common.confirm')}
            </DialogButton>
          </>
        }
      >
        {user.is_active && <OpenRidesNotice result={openRides} />}
        {user.is_active && riderRides.length > 0 && can('rides.act') && (
          <label className="mb-4 flex items-start gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={cancelRides}
              onChange={(e) => setCancelRides(e.target.checked)}
              disabled={blockUpdating}
              className="mt-0.5"
            />
            {t('users.block_cancel_rides')}
          </label>
        )}
        <textarea
          ref={blockReasonRef}
          value={blockReason}
          onChange={(e) => setBlockReason(e.target.value)}
          disabled={blockUpdating}
          placeholder={t(user.is_active ? 'users.block_reason' : 'users.unblock_reason')}
          aria-label={t(user.is_active ? 'users.block_reason' : 'users.unblock_reason')}
          className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-subtle disabled:opacity-60 sm:text-sm"
          rows={3}
        />
      </AdminDialog>
    </div>
  );
}

/**
 * Roles with `detail.full` (admins and the operator) get the full page above, with each action
 * behind its own capability; marketing gets the read-only view (00663), which reads only the
 * panel views. The role picks which component mounts, so the hooks of each never change.
 */
export default function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can, ready } = usePanelCan();
  if (!ready) return null;
  return can('detail.full') ? <AdminUserDetailPage key={id} /> : <UserDetailReadOnly key={id} userId={id} />;
}
