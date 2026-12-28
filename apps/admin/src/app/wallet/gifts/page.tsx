'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Gift, Plus } from 'lucide-react';
import { adminService } from '@tricigo/api';
import { TRICICOIN_NAME, formatTRC, formatTriciCoinNumber, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { WalletTransfer } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { AdminDialog, DialogButton } from '@/components/ui/AdminDialog';
import { SendGiftModal } from '@/components/ui/SendGiftModal';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { KPI_GRID, KpiCard } from '@/components/dashboard/KpiCard';
import { isReasonValid } from '@/lib/actionReason';
import { formatAdminDate } from '@/lib/formatDate';
import { useOncePerWindow } from '@/hooks/useOncePerWindow';
import { PANEL_PAGE_SIZES, usePanelList, usePanelMetadata } from '@/hooks/usePanelList';

const countAll = (signal: AbortSignal) => adminService.getGiftsTotal({ tab: 'all' }, signal);
const countActive = (signal: AbortSignal) => adminService.getGiftsTotal({ tab: 'gift' }, signal);
const countReversed = (signal: AbortSignal) => adminService.getGiftsTotal({ tab: 'reversed' }, signal);

type Filter = 'all' | 'gift' | 'reversed';

export default function GiftsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();

  const { filters, filter, rows: gifts, error, loading, sort, setSort, pagination, paginate, total, refresh, revision } =
    usePanelList({ tab: 'all' as Filter }, adminService.getGiftsPage, adminService.getGiftsTotal);
  const stats = usePanelMetadata(adminService.getGiftStats, revision);
  const unavailable = t('pagination.total_unavailable');
  const all = usePanelMetadata(countAll, revision, filters.tab !== 'all');
  const active = usePanelMetadata(countActive, revision, filters.tab !== 'gift');
  const reversed = usePanelMetadata(countReversed, revision, filters.tab !== 'reversed');
  const tabs: StatusTab<Filter>[] = [
    { id: 'all', label: t('gifts.filter_all', { defaultValue: 'Todos' }), count: (filters.tab === 'all' ? total : all) ?? undefined },
    { id: 'gift', label: t('gifts.filter_gifts', { defaultValue: 'Regalos' }), tone: 'success', count: (filters.tab === 'gift' ? total : active) ?? undefined },
    { id: 'reversed', label: t('gifts.filter_reversed', { defaultValue: 'Revertidos' }), tone: 'danger', count: (filters.tab === 'reversed' ? total : reversed) ?? undefined },
  ];

  // Senders with a frozen wallet. null: it could not be read, so both actions stay available.
  const [frozen, setFrozen] = useState<Set<string> | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [freezeModal, setFreezeModal] = useState<{ open: boolean; userId: string; reason: string }>({ open: false, userId: '', reason: '' });
  const [freezing, setFreezing] = useState(false);
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    action: () => void | Promise<void>;
    title: string;
    message: string;
    variant?: 'danger' | 'warning' | 'default';
  }>({ open: false, action: () => {}, title: '', message: '' });

  useEffect(() => {
    let current = true;
    setFrozen(null);
    if (!gifts.length) return;
    const senders = [...new Set(gifts.map(g => g.from_user_id).filter((id): id is string => !!id))];
    void adminService.getFrozenWalletUserIds(senders).then(ids => {
      if (current) setFrozen(new Set(ids));
    }).catch(() => {});
    return () => { current = false; };
  }, [gifts]);

  const handleReverse = (g: WalletTransfer) => {
    setConfirmModal({
      open: true,
      title: t('gifts.reverse_title', { defaultValue: 'Revertir regalo' }),
      message: t('gifts.reverse_confirm', {
        defaultValue: 'Esto crea un asiento de compensación que devuelve el saldo al emisor. No se puede deshacer.',
      }),
      variant: 'danger',
      action: async () => {
        setConfirmModal((prev) => ({ ...prev, open: false }));
        try {
          await adminService.reverseGift(g.id);
          showToast('success', t('gifts.reverse_success', { defaultValue: 'Regalo revertido' }));
          refresh();
        } catch (err) {
          showToast('error', getErrorMessage(err));
        }
      },
    });
  };

  const handleFreeze = (g: WalletTransfer) => {
    if (!g.from_user_id) return;
    setFreezeModal({ open: true, userId: g.from_user_id, reason: '' });
  };

  const closeFreeze = () => setFreezeModal((p) => ({ ...p, open: false }));

  const handleConfirmFreeze = async () => {
    if (freezing || !isReasonValid(freezeModal.reason)) return;
    setFreezing(true);
    try {
      await adminService.freezeWallet(freezeModal.userId, freezeModal.reason.trim());
      showToast('success', t('gifts.freeze_success', { defaultValue: 'Billetera congelada' }));
      setFreezeModal({ open: false, userId: '', reason: '' });
      refresh();
    } catch (err) {
      // The window stays with the reason, to try again.
      showToast('error', getErrorMessage(err));
    } finally {
      setFreezing(false);
    }
  };

  const handleUnfreeze = (g: WalletTransfer) => {
    if (!g.from_user_id) return;
    const uid = g.from_user_id;
    setConfirmModal({
      open: true,
      title: t('gifts.unfreeze_title', { defaultValue: 'Descongelar billetera' }),
      message: t('gifts.unfreeze_confirm', { defaultValue: 'El emisor podrá volver a enviar regalos y gastar su saldo.' }),
      action: async () => {
        setConfirmModal((prev) => ({ ...prev, open: false }));
        try {
          await adminService.unfreezeWallet(uid);
          showToast('success', t('gifts.unfreeze_success', { defaultValue: 'Billetera descongelada' }));
          refresh();
        } catch (err) {
          showToast('error', getErrorMessage(err));
        }
      },
    });
  };

  const giftOnce = useOncePerWindow(sendOpen, 'gift');
  const handleSendGift = async (args: { toUserId: string; amount: number; note: string }) => {
    setSending(true);
    try {
      const { repeated } = await giftOnce((requestId) => adminService.sendGift(args.toUserId, args.amount, args.note, requestId));
      showToast('success', repeated ? t('gifts.send_repeated') : t('gifts.send_success', { defaultValue: 'Regalo enviado' }));
      setSendOpen(false);
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      // After an error too: the gift may be done all the same.
      refresh();
      setSending(false);
    }
  };

  const kindLabel = useCallback((kind: string): string => {
    if (kind === 'gift_reversal') return t('gifts.kind_reversal', { defaultValue: 'Reversión' });
    if (kind === 'transfer') return t('gifts.kind_transfer', { defaultValue: 'Transferencia' });
    return t('gifts.kind_gift', { defaultValue: 'Regalo' });
  }, [t]);

  const columns: DataColumn<WalletTransfer>[] = useMemo(
    () => [
      {
        id: 'from_user_id',
        truncate: { maxWidth: '12rem', text: (g) => g.from_user?.full_name },
        header: t('gifts.col_from', { defaultValue: 'De' }),
        cell: (g) =>
          g.from_user_id ? (
            <div className="flex flex-col">
              <Link
                href={`/users/${g.from_user_id}`}
                className="truncate font-medium text-ink hover:text-primary-700 hover:underline dark:hover:text-primary-400"
              >
                {g.from_user?.full_name?.trim() || `${g.from_user_id.substring(0, 8)}…`}
              </Link>
              {g.from_user?.phone && (
                <span className="font-mono text-11 text-ink-muted">{g.from_user.phone}</span>
              )}
            </div>
          ) : (
            <span className="text-ink-muted">{t('gifts.from_platform', { defaultValue: 'Plataforma' })}</span>
          ),
        primary: true,
        width: '210px',
      },
      {
        id: 'to_user_id',
        truncate: { maxWidth: '12rem', text: (g) => g.to_user?.full_name },
        header: t('gifts.col_to', { defaultValue: 'Para' }),
        cell: (g) => (
          <div className="flex flex-col">
            <Link
              href={`/users/${g.to_user_id}`}
              className="truncate text-ink hover:text-primary-700 hover:underline dark:hover:text-primary-400"
            >
              {g.to_user?.full_name?.trim() || `${g.to_user_id.substring(0, 8)}…`}
            </Link>
            {g.to_user?.phone && (
              <span className="font-mono text-11 text-ink-muted">{g.to_user.phone}</span>
            )}
          </div>
        ),
        width: '210px',
      },
      {
        id: 'amount',
        header: t('gifts.col_amount', { defaultValue: 'Monto' }),
        cell: (g) => <span className="whitespace-nowrap font-medium text-ink">{formatTRC(g.amount)}</span>,
        align: 'right',
        mono: true,
        width: '140px',
        secondary: true,
      },
      {
        id: 'kind',
        header: t('gifts.col_kind', { defaultValue: 'Tipo' }),
        cell: (g) => <span className="text-ink-muted">{kindLabel(g.kind)}</span>,
        width: '130px',
        hideBelow: 'md',
      },
      {
        id: 'status',
        header: t('gifts.col_status', { defaultValue: 'Estado' }),
        cell: (g) =>
          g.reversed_at ? (
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-11 font-medium text-red-700 dark:bg-red-500/10 dark:text-red-400">
              {t('gifts.status_reversed', { defaultValue: 'Revertido' })}
            </span>
          ) : (
            <span className="text-ink-subtle">—</span>
          ),
        width: '120px',
      },
      {
        id: 'created_at',
        header: t('gifts.col_date', { defaultValue: 'Fecha' }),
        cell: (g) => <span className="text-ink-muted">{formatAdminDate(g.created_at)}</span>,
        sortKey: 'created_at',
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [t, kindLabel],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-full flex-[1_1_10rem]">
          <p className="font-mono text-10 font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('gifts.page_eyebrow', { defaultValue: 'Billeteras · regalos' })}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('gifts.title', { defaultValue: 'Regalos' })}
          </h1>
          <p className="mt-0.5 text-12.5 text-ink-muted">
            {t('gifts.page_description', { defaultValue: 'Transferencias de saldo entre usuarios (closed-loop). Puedes enviar un regalo manual o revertir uno fraudulento.' })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSendOpen(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-500 px-3.5 py-2 text-13 font-medium text-black hover:bg-primary-400"
        >
          <Plus className="h-4 w-4" />
          {t('gifts.send_button', { defaultValue: 'Enviar regalo' })}
        </button>
      </div>

      <h2 className="text-sm font-medium text-ink">{t('gifts.summary_all')}</h2>
      <div className={KPI_GRID}>
        <KpiCard label={t('gifts.kpi_total', { defaultValue: 'Total regalos' })} value={stats ? String(stats.total_gifts) : unavailable} />
        <KpiCard
          label={t('gifts.kpi_reversed', { defaultValue: 'Revertidos' })}
          value={stats ? String(stats.reversed) : unavailable}
          tone={stats && stats.reversed > 0 ? 'danger' : 'default'}
        />
        <KpiCard
          label={t('gifts.kpi_volume', { defaultValue: 'Volumen activo' })}
          value={stats ? formatTriciCoinNumber(stats.volume_cup) : unavailable}
          hint={stats ? TRICICOIN_NAME : undefined}
          tone="primary"
        />
        <KpiCard label={t('gifts.kpi_7d', { defaultValue: 'Últimos 7 días' })} value={stats ? String(stats.gifts_7d) : unavailable} />
      </div>

      <FilterBar<Filter> tabs={tabs} activeTab={filters.tab} onTabChange={tab => filter({ tab })} />

      <DataTable<WalletTransfer>
        columns={columns}
        rows={gifts}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={refresh}
        empty={{
          icon: Gift,
          title: t('gifts.empty_title', { defaultValue: 'Sin regalos' }),
          body: t('gifts.empty_body', { defaultValue: 'Todavía nadie envió un regalo. Cuando suceda, vas a verlo aquí.' }),
        }}
        filtered={filters.tab !== 'all'}
        onClearFilters={() => filter({ tab: 'all' })}
        sort={sort}
        onSortChange={setSort}
        pagination={pagination}
        pageSizes={PANEL_PAGE_SIZES}
        onPaginationChange={paginate}
        rowActions={[
          {
            label: t('gifts.action_reverse', { defaultValue: 'Revertir' }),
            tone: 'danger',
            // A gift from the platform has no sender to give it back to: admin_reverse_gift refuses it.
            visible: (g) => g.kind === 'gift' && !g.reversed_at && !!g.from_user_id,
            onClick: handleReverse,
          },
          {
            label: t('gifts.action_freeze', { defaultValue: 'Congelar emisor' }),
            tone: 'danger',
            visible: (g) => !!g.from_user_id && !frozen?.has(g.from_user_id),
            onClick: handleFreeze,
          },
          {
            label: t('gifts.action_unfreeze', { defaultValue: 'Descongelar emisor' }),
            visible: (g) => !!g.from_user_id && (frozen === null || frozen.has(g.from_user_id)),
            onClick: handleUnfreeze,
          },
        ]}
      />

      <SendGiftModal
        open={sendOpen}
        loading={sending}
        onConfirm={handleSendGift}
        onCancel={() => setSendOpen(false)}
      />

      <AdminConfirmModal
        open={confirmModal.open}
        title={confirmModal.title}
        message={confirmModal.message}
        variant={confirmModal.variant}
        onConfirm={confirmModal.action}
        onCancel={() => setConfirmModal((prev) => ({ ...prev, open: false }))}
      />

      <AdminDialog
        open={freezeModal.open}
        title={t('gifts.freeze_title', { defaultValue: 'Congelar billetera' })}
        description={t('gifts.freeze_help', { defaultValue: 'El emisor no podrá enviar regalos ni gastar su saldo hasta descongelar.' })}
        onClose={closeFreeze}
        busy={freezing}
        actions={
          <>
            <DialogButton onClick={closeFreeze} disabled={freezing}>{t('gifts.cancel', { defaultValue: 'Cancelar' })}</DialogButton>
            <DialogButton tone="danger" onClick={() => void handleConfirmFreeze()} disabled={freezing || !isReasonValid(freezeModal.reason)}>
              {freezing ? t('common.processing') : t('gifts.freeze_confirm', { defaultValue: 'Congelar' })}
            </DialogButton>
          </>
        }
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-ink">{t('gifts.freeze_reason', { defaultValue: 'Motivo (obligatorio)' })}</span>
          <textarea
            value={freezeModal.reason}
            onChange={(e) => setFreezeModal((p) => ({ ...p, reason: e.target.value }))}
            rows={3}
            disabled={freezing}
            className="resize-none rounded-lg border border-line-strong bg-surface px-3 py-2 text-base text-ink disabled:opacity-60 sm:text-sm"
          />
        </label>
      </AdminDialog>
    </div>
  );
}
