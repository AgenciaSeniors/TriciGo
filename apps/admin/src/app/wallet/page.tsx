'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Inbox } from 'lucide-react';
import { WalletV2BonusPushButton } from '@/components/wallet/WalletV2BonusPushButton';
import { adminService } from '@tricigo/api/services/admin';
import { formatTriciCoin, formatTriciCoinNumber, getErrorMessage } from '@tricigo/utils';
import { PersonCell, PLATFORM_USER_ID } from '@/components/data/PersonCell';
import { useTranslation } from '@tricigo/i18n';
import { useAdminUser } from '@/lib/useAdminUser';
import { usePanelCan } from '@/lib/usePanelCan';
import type {
  LedgerTransaction,
  WalletRechargeRequest,
} from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { AdminConfirmModal } from '@/components/ui/AdminConfirmModal';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { formatAdminDate } from '@/lib/formatDate';
import { exportToCsv } from '@/lib/exportCsv';

const PAGE_SIZE = 20;

type Tab = 'recharges' | 'ledger';

type RechargeRow = WalletRechargeRequest & { user_name: string };

type WalletStats = {
  total_in_circulation: number;
  pending_redemptions_count: number;
  pending_redemptions_amount: number;
};

// PASS #3 ADMIN-LEDGER-LABEL: map raw ledger_entry_type enum → Spanish so the
// admin ledger book is readable for non-technical support staff (was rendering
// the bare enum like "ride_payment").
const LEDGER_TYPE_LABELS: Record<string, string> = {
  recharge: 'Recarga',
  ride_payment: 'Pago de viaje',
  ride_hold: 'Retención de viaje',
  ride_hold_release: 'Liberación de retención',
  commission: 'Comisión',
  transfer_in: 'Transferencia recibida',
  transfer_out: 'Transferencia enviada',
  promo_credit: 'Crédito promocional',
  redemption: 'Canje',
  adjustment: 'Ajuste',
  fx_revaluation: 'Revaluación cambiaria',
  insurance_premium: 'Prima de seguro',
  refund: 'Reembolso',
  quota_deduction: 'Descuento de cuota',
  quota_recharge: 'Recarga de cuota',
};
export default function WalletPage() {
  const { userId: adminUserId } = useAdminUser();
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const { showToast } = useToast();
  const ledgerTypeLabel = useCallback((type: string, fallback: string) => {
    const defaultValue = Object.hasOwn(LEDGER_TYPE_LABELS, type) ? LEDGER_TYPE_LABELS[type] : fallback;
    return t(`wallet_admin.ltype_${type}`, { defaultValue });
  }, [t]);

  const [stats, setStats] = useState<WalletStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('recharges');
  const [recharges, setRecharges] = useState<RechargeRow[]>([]);
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [processing, setProcessing] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    action: () => void | Promise<void>;
    title: string;
    message: string;
    variant?: 'danger' | 'warning' | 'default';
    inputPlaceholder?: string;
  }>({ open: false, action: () => {}, title: '', message: '' });

  const [sortRecharges, setSortRecharges] = useState<SortState | null>({
    columnId: 'created_at',
    direction: 'desc',
  });
  const [sortTransactions, setSortTransactions] = useState<SortState | null>({
    columnId: 'created_at',
    direction: 'desc',
  });

  const TABS: StatusTab<Tab>[] = useMemo(() => [
    { id: 'recharges', label: t('wallet_admin.tab_recharges', { defaultValue: 'Recargas pendientes' }), tone: 'info' },
    { id: 'ledger', label: t('wallet_admin.tab_ledger', { defaultValue: 'Libro mayor' }), tone: 'default' },
  ], [t]);

  // Fetch summary on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await adminService.getWalletStats();
        if (!cancelled) setStats(data);
      } catch {
        // stats are best-effort; do not surface as page error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchTabData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'recharges') {
        const data = await adminService.getPendingRecharges(page, PAGE_SIZE);
        setRecharges(data as RechargeRow[]);
      } else {
        const data = await adminService.getAdminTransactions(page, PAGE_SIZE);
        setTransactions(data);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [tab, page, t]);

  useEffect(() => {
    void fetchTabData();
  }, [fetchTabData]);

  const sortRows = useCallback(
    <T,>(rows: T[], sort: SortState | null): T[] => {
      if (!sort) return rows;
      const dir = sort.direction === 'asc' ? 1 : -1;
      const key = sort.columnId as keyof T;
      return [...rows].sort((a, b) => {
        const av = a[key] as unknown;
        const bv = b[key] as unknown;
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
        return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
      });
    },
    [],
  );

  const sortedRecharges = useMemo(
    () => sortRows(recharges, sortRecharges),
    [recharges, sortRecharges, sortRows],
  );
  const sortedTransactions = useMemo(
    () => sortRows(transactions, sortTransactions),
    [transactions, sortTransactions, sortRows],
  );

  async function handleRecharge(r: RechargeRow, action: 'approved' | 'rejected') {
    const id = r.id;
    if (action === 'approved') {
      setConfirmModal({
        open: true,
        title: t('wallet_admin.approve_recharge_title', { defaultValue: 'Aprobar recarga' }),
        message: t('wallet_admin.approve_recharge_msg', {
          amount: formatTriciCoin(r.amount),
          user: r.user_name || '—',
          defaultValue: '¿Confirmas acreditar {{amount}} a {{user}}? Esta acción acredita el saldo al usuario.',
        }),
        action: async () => {
          setConfirmModal((prev) => ({ ...prev, open: false }));
          setProcessing(id);
          try {
            await adminService.processRecharge(id, adminUserId, true);
            setRecharges((prev) => prev.filter((r) => r.id !== id));
            showToast('success', t('wallet_admin.toast_recharge_approved', { defaultValue: 'Recarga aprobada' }));
          } catch (err) {
            showToast('error', getErrorMessage(err));
          } finally {
            setProcessing(null);
          }
        },
      });
    } else {
      setRejectReason('');
      setConfirmModal({
        open: true,
        title: t('wallet_admin.reject_recharge_title', { defaultValue: 'Rechazar recarga' }),
        message: t('wallet_admin.reject_recharge_msg', { defaultValue: 'Cuéntanos el motivo del rechazo (el usuario lo va a ver).' }),
        variant: 'danger',
        inputPlaceholder: t('wallet_admin.reject_reason_placeholder', { defaultValue: 'Motivo del rechazo' }),
        action: async () => {
          setConfirmModal((prev) => ({ ...prev, open: false }));
          setProcessing(id);
          try {
            await adminService.processRecharge(id, adminUserId, false, rejectReason);
            setRecharges((prev) => prev.filter((r) => r.id !== id));
            showToast('success', t('wallet_admin.toast_recharge_rejected', { defaultValue: 'Recarga rechazada' }));
          } catch (err) {
            showToast('error', getErrorMessage(err));
          } finally {
            setProcessing(null);
          }
        },
      });
    }
  }

  const rechargeColumns: DataColumn<RechargeRow>[] = useMemo(
    () => [
      {
        id: 'user_name',
        header: t('wallet_admin.col_user', { defaultValue: 'Usuario' }),
        cell: (r) => <span className="font-medium text-ink">{r.user_name || '—'}</span>,
        primary: true,
      },
      {
        id: 'amount',
        header: t('wallet_admin.col_amount', { defaultValue: 'Monto' }),
        cell: (r) => <span className="font-medium text-ink">{formatTriciCoin(r.amount)}</span>,
        align: 'right',
        mono: true,
        sortKey: 'amount',
        width: '160px',
        secondary: true,
      },
      {
        id: 'created_at',
        header: t('wallet_admin.col_requested', { defaultValue: 'Solicitado' }),
        cell: (r) => <span className="text-ink-muted">{formatAdminDate(r.created_at)}</span>,
        sortKey: 'created_at',
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [t],
  );

  const ledgerColumns: DataColumn<LedgerTransaction>[] = useMemo(
    () => [
      {
        id: 'description',
        header: t('wallet_admin.col_description', { defaultValue: 'Descripción' }),
        cell: (tx) => <span className="font-medium text-ink">{tx.description || '—'}</span>,
        primary: true,
      },
      {
        id: 'participants',
        header: t('people.wallet_owners'),
        cell: (tx) => {
          const owners = tx.participants?.filter((p) => p.user_id !== PLATFORM_USER_ID);
          return owners?.length ? (
            <div className="flex flex-col gap-1">
              {owners.map(({ user_id, owner }) => <PersonCell key={user_id} id={user_id} person={owner} />)}
            </div>
          ) : <PersonCell id={null} />;
        },
      },
      {
        id: 'type',
        header: t('wallet_admin.col_type', { defaultValue: 'Tipo' }),
        cell: (tx) => (
          <span className="inline-flex items-center rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] text-ink-muted">
            {ledgerTypeLabel(tx.type, 'Otro')}
          </span>
        ),
        width: '160px',
      },
      {
        id: 'amount',
        header: t('wallet_admin.col_amount', { defaultValue: 'Monto' }),
        cell: (tx) => (
          <span className="font-medium text-ink tabular-nums">
            {tx.amount != null ? formatTriciCoin(tx.amount) : '—'}
          </span>
        ),
        width: '120px',
      },
      {
        id: 'reference_id',
        header: t('wallet_admin.col_reference', { defaultValue: 'Referencia' }),
        cell: (tx) =>
          tx.reference_id ? tx.reference_id.slice(0, 10) + '…' : <span className="text-ink-subtle">—</span>,
        mono: true,
        hideBelow: 'md',
        width: '150px',
      },
      {
        id: 'created_at',
        header: t('wallet_admin.col_date', { defaultValue: 'Fecha' }),
        cell: (tx) => <span className="text-ink-muted">{formatAdminDate(tx.created_at)}</span>,
        sortKey: 'created_at',
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [ledgerTypeLabel, t],
  );

  const handleExport = () => {
    if (tab === 'recharges') {
      exportToCsv(
        sortedRecharges.map((row) => ({
          ...row,
          status: t(`wallet_admin.recharge_status_${row.status}`, { defaultValue: row.status }),
        })),
        [
          { key: 'user_name', label: t('wallet_admin.col_user', { defaultValue: 'Usuario' }) },
          { key: 'amount', label: t('wallet_admin.col_amount', { defaultValue: 'Monto' }) },
          { key: 'status', label: t('wallet_admin.col_status', { defaultValue: 'Estado' }) },
          { key: 'created_at', label: t('wallet_admin.col_created', { defaultValue: 'Creado' }) },
        ],
        'wallet-recharges',
      );
    } else {
      exportToCsv(
        sortedTransactions.map((row) => ({
          ...row,
          type: ledgerTypeLabel(row.type, row.type),
        })),
        [
          { key: 'description', label: t('wallet_admin.col_description', { defaultValue: 'Descripción' }) },
          { key: 'type', label: t('wallet_admin.col_type', { defaultValue: 'Tipo' }) },
          { key: 'amount', label: t('wallet_admin.col_amount', { defaultValue: 'Monto' }) },
          { key: 'reference_id', label: t('wallet_admin.col_reference', { defaultValue: 'Referencia' }) },
          { key: 'created_at', label: t('wallet_admin.col_date', { defaultValue: 'Fecha' }) },
        ],
        'wallet-ledger',
      );
    }
  };

  const listData = tab === 'recharges' ? sortedRecharges : sortedTransactions;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('wallet_admin.page_eyebrow', { defaultValue: 'Gente · billeteras' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('wallet_admin.title', { defaultValue: 'Billeteras' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {t('wallet_admin.page_description', { defaultValue: 'TriciCoin en circulación, recargas y el libro mayor de movimientos.' })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {can('money.act') && <WalletV2BonusPushButton />}
          <button
            type="button"
            onClick={handleExport}
            disabled={listData.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {t('wallet_admin.export_csv', { defaultValue: 'Exportar CSV' })}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4">
        <KpiCard
          label={t('wallet_admin.kpi_circulation', { defaultValue: 'TriciCoin en circulación' })}
          value={stats ? formatTriciCoinNumber(stats.total_in_circulation) : '—'}
          unit="TRC"
          tone="primary"
          loading={!stats}
        />
      </div>

      <FilterBar<Tab>
        sticky
        tabs={TABS}
        activeTab={tab}
        onTabChange={(id) => {
          setTab(id);
          setPage(0);
        }}
      />

      {tab === 'recharges' && (
        <DataTable<RechargeRow>
          columns={rechargeColumns}
          rows={sortedRecharges}
          keyField="id"
          loading={loading}
          error={error}
          onRetry={() => void fetchTabData()}
          empty={{
            icon: CheckCircle2,
            tone: 'success',
            title: t('wallet_admin.empty_recharges_title', { defaultValue: 'Sin recargas pendientes' }),
            body: t('wallet_admin.empty_recharges_body', { defaultValue: 'Ningún usuario está esperando acreditación.' }),
          }}
          sort={sortRecharges}
          onSortChange={setSortRecharges}
          pagination={{ page, pageSize: PAGE_SIZE, hasMore: recharges.length === PAGE_SIZE }}
          onPaginationChange={(next) => setPage(next.page)}
          rowActions={can('money.act') ? [
            {
              label: t('wallet_admin.action_approve', { defaultValue: 'Aprobar' }),
              onClick: (r) => {
                if (processing !== r.id) void handleRecharge(r, 'approved');
              },
            },
            {
              label: t('wallet_admin.action_reject', { defaultValue: 'Rechazar' }),
              tone: 'danger',
              onClick: (r) => {
                if (processing !== r.id) void handleRecharge(r, 'rejected');
              },
            },
          ] : undefined}
        />
      )}

      {tab === 'ledger' && (
        <DataTable<LedgerTransaction>
          columns={ledgerColumns}
          rows={sortedTransactions}
          keyField="id"
          loading={loading}
          error={error}
          onRetry={() => void fetchTabData()}
          empty={{
            icon: Inbox,
            title: t('wallet_admin.empty_ledger_title', { defaultValue: 'Sin movimientos' }),
            body: t('wallet_admin.empty_ledger_body', { defaultValue: 'Todavía no hay transacciones registradas en el libro mayor.' }),
          }}
          sort={sortTransactions}
          onSortChange={setSortTransactions}
          pagination={{ page, pageSize: PAGE_SIZE, hasMore: transactions.length === PAGE_SIZE }}
          onPaginationChange={(next) => setPage(next.page)}
        />
      )}

      <AdminConfirmModal
        open={confirmModal.open}
        title={confirmModal.title}
        message={confirmModal.message}
        variant={confirmModal.variant}
        inputValue={rejectReason}
        onInputChange={(val) => setRejectReason(val)}
        inputPlaceholder={confirmModal.inputPlaceholder}
        onConfirm={confirmModal.action}
        onCancel={() => setConfirmModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
