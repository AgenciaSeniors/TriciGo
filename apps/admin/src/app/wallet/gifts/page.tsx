'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Gift, Plus } from 'lucide-react';
import { adminService, getSupabaseClient } from '@tricigo/api';
import { formatCUP, getErrorMessage } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { WalletTransfer } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { SendGiftModal } from '@/components/ui/SendGiftModal';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { formatAdminDate } from '@/lib/formatDate';
import { useRequestGuard } from '@/hooks/useRequestGuard';

const PAGE_SIZE = 20;

type Filter = 'all' | 'gift' | 'reversed';

async function fetchGiftPage(filter: Filter, offset: number): Promise<WalletTransfer[]> {
  if (filter === 'all') return adminService.listGifts(PAGE_SIZE + 1, offset);

  const query = getSupabaseClient()
    .from('wallet_transfers')
    .select(
      'id, from_user_id, to_user_id, amount, transaction_id, note, kind, ' +
      'reversed_at, reversed_by, reversal_of, created_at, ' +
      'from_user:users!wallet_transfers_from_user_id_fkey(id, full_name, phone), ' +
      'to_user:users!wallet_transfers_to_user_id_fkey(id, full_name, phone)',
    )
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE);
  if (filter === 'gift') query.eq('kind', 'gift').is('reversed_at', null);
  else query.or('reversed_at.not.is.null,kind.eq.gift_reversal');
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as unknown as WalletTransfer[];
}

export default function GiftsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();

  const TABS: StatusTab<Filter>[] = useMemo(() => [
    { id: 'all', label: t('gifts.filter_all', { defaultValue: 'Todos' }) },
    { id: 'gift', label: t('gifts.filter_gifts', { defaultValue: 'Regalos' }), tone: 'success' },
    { id: 'reversed', label: t('gifts.filter_reversed', { defaultValue: 'Revertidos' }), tone: 'danger' },
  ], [t]);

  const [gifts, setGifts] = useState<WalletTransfer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<SortState | null>({ columnId: 'created_at', direction: 'desc' });
  // Senders with a frozen wallet. null: it could not be read, so both actions stay available.
  const [frozen, setFrozen] = useState<Set<string> | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [stats, setStats] = useState({ total_gifts: 0, reversed: 0, volume_cup: 0, gifts_7d: 0, distinct_senders: 0 });
  const [freezeModal, setFreezeModal] = useState<{ open: boolean; userId: string; reason: string }>({ open: false, userId: '', reason: '' });
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    action: () => void | Promise<void>;
    title: string;
    message: string;
    variant?: 'danger' | 'warning' | 'default';
  }>({ open: false, action: () => {}, title: '', message: '' });

  const beginRequest = useRequestGuard();
  const fetchData = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const [fetched, s] = await Promise.all([
        fetchGiftPage(filter, page * PAGE_SIZE),
        adminService.getGiftStats().catch(() => null),
      ]);
      if (!isLatest()) return;
      const rows = fetched.slice(0, PAGE_SIZE);
      const senders = [...new Set(rows.map((g) => g.from_user_id).filter((id): id is string => !!id))];
      const frozenIds = await adminService.getFrozenWalletUserIds(senders).catch(() => null);
      if (!isLatest()) return;
      setFrozen(frozenIds && new Set(frozenIds));
      setGifts(rows);
      setHasMore(fetched.length > PAGE_SIZE);
      if (s) setStats(s);
    } catch (err) {
      if (!isLatest()) return;
      setGifts([]);
      setHasMore(false);
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginRequest, filter, page]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const sortedGifts = useMemo(() => {
    if (!sort) return gifts;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof WalletTransfer;
    return [...gifts].sort((a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')) * dir);
  }, [gifts, sort]);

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
          await fetchData();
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
      await fetchData();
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
          await fetchData();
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
      await fetchData();
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const kindLabel = (kind: string): string => {
    if (kind === 'gift_reversal') return t('gifts.kind_reversal', { defaultValue: 'Reversión' });
    if (kind === 'transfer') return t('gifts.kind_transfer', { defaultValue: 'Transferencia' });
    return t('gifts.kind_gift', { defaultValue: 'Regalo' });
  };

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
                className="truncate font-medium text-ink hover:text-primary-600 hover:underline"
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
              className="truncate text-ink hover:text-primary-600 hover:underline"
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
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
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
    [t],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('gifts.page_eyebrow', { defaultValue: 'Billeteras · regalos' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('gifts.title', { defaultValue: 'Regalos' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('gifts.page_description', { defaultValue: 'Transferencias de saldo entre usuarios (closed-loop). Puedes enviar un regalo manual o revertir uno fraudulento.' })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSendOpen(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-[13px] font-medium text-white hover:bg-primary-700"
        >
          <Plus className="h-4 w-4" />
          {t('gifts.send_button', { defaultValue: 'Enviar regalo' })}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KpiCard label={t('gifts.kpi_total', { defaultValue: 'Total regalos' })} value={String(stats.total_gifts)} loading={loading} />
        <KpiCard
          label={t('gifts.kpi_reversed', { defaultValue: 'Revertidos' })}
          value={String(stats.reversed)}
          tone={stats.reversed > 0 ? 'danger' : 'default'}
          loading={loading}
        />
        <KpiCard
          label={t('gifts.kpi_volume', { defaultValue: 'Volumen activo' })}
          value={formatCUP(stats.volume_cup).replace('CUP', '').trim()}
          unit="CUP"
          tone="primary"
          loading={loading}
        />
        <KpiCard label={t('gifts.kpi_7d', { defaultValue: 'Últimos 7 días' })} value={String(stats.gifts_7d)} loading={loading} />
      </div>

      <FilterBar<Filter>
        tabs={TABS}
        activeTab={filter}
        onTabChange={(id) => {
          setFilter(id);
          setPage(0);
        }}
      />

      <DataTable<WalletTransfer>
        columns={columns}
        rows={sortedGifts}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void fetchData()}
        empty={{
          icon: Gift,
          title: t('gifts.empty_title', { defaultValue: 'Sin regalos' }),
          body: t('gifts.empty_body', { defaultValue: 'Todavía nadie envió un regalo. Cuando suceda, vas a verlo aquí.' }),
        }}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore }}
        pageSizes={[]}
        onPaginationChange={(next) => setPage(next.page)}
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
            <h3 className="font-display text-[18px] font-semibold text-ink">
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
