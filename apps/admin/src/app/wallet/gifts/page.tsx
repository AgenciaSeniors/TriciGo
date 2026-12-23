'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Gift, Plus } from 'lucide-react';
import { adminService } from '@tricigo/api';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { WalletTransfer } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { SendGiftModal } from '@/components/ui/SendGiftModal';
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { KPI_GRID, KpiCard } from '@/components/dashboard/KpiCard';
import { formatAdminDate } from '@/lib/formatDate';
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

  const handleConfirmFreeze = async () => {
    if (freezeModal.reason.trim().length < 3) return;
    try {
      await adminService.freezeWallet(freezeModal.userId, freezeModal.reason.trim());
      showToast('success', t('gifts.freeze_success', { defaultValue: 'Billetera congelada' }));
      setFreezeModal({ open: false, userId: '', reason: '' });
      refresh();
    } catch (err) {
      showToast('error', getErrorMessage(err));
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

  const handleSendGift = async (args: { toUserId: string; amount: number; note: string }) => {
    setSending(true);
    try {
      await adminService.sendGift(args.toUserId, args.amount, args.note);
      showToast('success', t('gifts.send_success', { defaultValue: 'Regalo enviado' }));
      setSendOpen(false);
      refresh();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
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
                <span className="font-mono text-[11px] text-ink-muted">{g.from_user.phone}</span>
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
              <span className="font-mono text-[11px] text-ink-muted">{g.to_user.phone}</span>
            )}
          </div>
        ),
        width: '210px',
      },
      {
        id: 'amount',
        header: t('gifts.col_amount', { defaultValue: 'Monto' }),
        cell: (g) => <span className="font-medium text-ink">{formatCUP(g.amount)}</span>,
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
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 dark:bg-red-500/10 dark:text-red-400">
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
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('gifts.page_eyebrow', { defaultValue: 'Billeteras · regalos' })}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('gifts.title', { defaultValue: 'Regalos' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('gifts.page_description', { defaultValue: 'Transferencias de saldo entre usuarios (closed-loop). Puedes enviar un regalo manual o revertir uno fraudulento.' })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSendOpen(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-500 px-3.5 py-2 text-[13px] font-medium text-black hover:bg-primary-400"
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
          value={stats ? formatCUP(stats.volume_cup).replace('CUP', '').trim() : unavailable}
          unit={stats ? 'CUP' : undefined}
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

      {freezeModal.open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4"
          onClick={() => setFreezeModal((p) => ({ ...p, open: false }))}
        >
          <div className="admin-card my-auto max-h-[90dvh] w-full max-w-md overflow-y-auto p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="font-display text-title-lg font-semibold text-ink">
              {t('gifts.freeze_title', { defaultValue: 'Congelar billetera' })}
            </h3>
            <p className="mt-0.5 text-[12.5px] text-ink-muted">
              {t('gifts.freeze_help', { defaultValue: 'El emisor no podrá enviar regalos ni gastar su saldo hasta descongelar.' })}
            </p>
            <label className="mt-4 flex flex-col gap-1">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
                {t('gifts.freeze_reason', { defaultValue: 'Motivo (obligatorio)' })}
              </span>
              <textarea
                value={freezeModal.reason}
                onChange={(e) => setFreezeModal((p) => ({ ...p, reason: e.target.value }))}
                rows={3}
                className="rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink focus:border-primary-500 focus:outline-none resize-none"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFreezeModal((p) => ({ ...p, open: false }))}
                className="rounded-lg border border-line bg-surface px-4 py-2 text-[13px] font-medium text-ink hover:bg-surface-sunken"
              >
                {t('gifts.cancel', { defaultValue: 'Cancelar' })}
              </button>
              <button
                type="button"
                disabled={freezeModal.reason.trim().length < 3}
                onClick={handleConfirmFreeze}
                className="rounded-lg bg-red-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {t('gifts.freeze_confirm', { defaultValue: 'Congelar' })}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
