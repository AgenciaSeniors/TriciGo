'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Download, Inbox } from 'lucide-react';
import { WalletV2BonusPushButton } from '@/components/wallet/WalletV2BonusPushButton';
import { adminService, validLedgerReference, type LedgerFilters } from '@tricigo/api/services/admin';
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
import { DataTable, type DataColumn } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { formatAdminDate } from '@/lib/formatDate';
import { exportToCsv } from '@/lib/exportCsv';
import { PANEL_PAGE_SIZES, usePanelList, usePanelMetadata } from '@/hooks/usePanelList';

type Tab = 'recharges' | 'ledger';

type RechargeRow = WalletRechargeRequest & { user_name: string };

interface PendingDecision {
  row: RechargeRow;
  kind: 'approved' | 'rejected';
  reason: string;
}

const LEDGER_STATUSES: LedgerTransaction['status'][] = ['pending', 'posted', 'archived', 'reversed'];
const ledgerField = 'h-9 min-w-0 rounded-lg border border-line bg-surface px-2 text-sm text-ink';

const LEDGER_TYPES: LedgerTransaction['type'][] = [
  'recharge', 'ride_payment', 'ride_hold', 'ride_hold_release', 'commission', 'transfer_in',
  'transfer_out', 'promo_credit', 'redemption', 'adjustment', 'fx_revaluation', 'insurance_premium',
  'refund', 'quota_deduction', 'quota_recharge',
];

export default function WalletPage() {
  const { userId: adminUserId } = useAdminUser();
  const { t } = useTranslation('admin');
  const { can } = usePanelCan();
  const { showToast } = useToast();
  const ledgerTypeLabel = useCallback((type: string, fallback: string) => {
    return t(`wallet_admin.ltype_${type}`, { defaultValue: fallback });
  }, [t]);

  const [tab, setTab] = useState<Tab>('recharges');
  const [reference, setReference] = useState('');
  const invalidReference = !validLedgerReference(reference.trim());
  const pending = usePanelList({}, adminService.getPendingRechargesPage, adminService.getPendingRechargesTotal,
    { enabled: tab === 'recharges' });
  const ledger = usePanelList<LedgerFilters, LedgerTransaction>({},
    adminService.getAdminTransactionsPage, adminService.getAdminTransactionsTotal, { enabled: tab === 'ledger' });
  const stats = usePanelMetadata(adminService.getWalletStats, pending.revision);
  const current = tab === 'recharges' ? pending : ledger;
  const [processing, setProcessing] = useState<string | null>(null);
  // TG-297: one pending decision holds the row, the kind and the reason being typed.
  // The confirm handler is derived from the current render, so it never reads a
  // reason from an older dialog.
  const [decision, setDecision] = useState<PendingDecision | null>(null);
  const deciding = useRef(false);
  const closeDecision = useCallback(() => setDecision(null), []);

  const TABS: StatusTab<Tab>[] = useMemo(() => [
    { id: 'recharges', label: t('wallet_admin.tab_recharges', { defaultValue: 'Recargas pendientes' }), tone: 'info' },
    { id: 'ledger', label: t('wallet_admin.tab_ledger', { defaultValue: 'Libro mayor' }), tone: 'default' },
  ], [t]);

  function openDecision(row: RechargeRow, kind: PendingDecision['kind']) {
    // Every decision starts with a fresh draft.
    setDecision({ row, kind, reason: '' });
  }

  async function confirmDecision() {
    // Snapshot once, before awaiting, and lock against a second click.
    const current = decision;
    if (!current || deciding.current) return;
    deciding.current = true;
    const { row, kind, reason } = current;
    setDecision(null);
    setProcessing(row.id);
    try {
      if (kind === 'approved') {
        await adminService.processRecharge(row.id, adminUserId, true);
      } else {
        await adminService.processRecharge(row.id, adminUserId, false, reason);
      }
      pending.refresh();
      showToast('success', kind === 'approved'
        ? t('wallet_admin.toast_recharge_approved', { defaultValue: 'Recarga aprobada' })
        : t('wallet_admin.toast_recharge_rejected', { defaultValue: 'Recarga rechazada' }));
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setProcessing(null);
      deciding.current = false;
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
        pending.rows.map((row) => ({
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
        ledger.rows.map((row) => ({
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
            disabled={current.rows.length === 0}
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
          value={stats ? formatTriciCoinNumber(stats.total_in_circulation) : t('pagination.total_unavailable')}
          unit={stats ? "TRC" : undefined}
          tone="primary"
        />
      </div>

      <FilterBar<Tab>
        sticky
        tabs={TABS}
        activeTab={tab}
        onTabChange={(id) => {
          setTab(id);
          const target = id === 'recharges' ? pending : ledger;
          target.paginate({ page: 0, pageSize: target.pagination.pageSize });
        }}
      />

      {tab === 'ledger' && (
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <select
            className={ledgerField}
            aria-label={t('wallet_admin.filter_type')}
            value={ledger.filters.type ?? ''}
            onChange={e => ledger.filter({ type: (e.target.value || undefined) as LedgerFilters['type'] })}
          >
            <option value="">{t('wallet_admin.filter_type')}</option>
            {LEDGER_TYPES.map(type => (
              <option key={type} value={type}>{ledgerTypeLabel(type, type)}</option>
            ))}
          </select>
          <select
            className={ledgerField}
            aria-label={t('wallet_admin.filter_status')}
            value={ledger.filters.status ?? ''}
            onChange={e => ledger.filter({ status: (e.target.value || undefined) as LedgerFilters['status'] })}
          >
            <option value="">{t('wallet_admin.filter_status')}</option>
            {LEDGER_STATUSES.map(status => (
              <option key={status} value={status}>{t('wallet_admin.ledger_status_' + status)}</option>
            ))}
          </select>
          {(['dateFrom', 'dateTo'] as const).map(field => {
            const label = t(field === 'dateFrom' ? 'wallet_admin.filter_from' : 'wallet_admin.filter_to');
            return (
              <label key={field} className="flex flex-col gap-1 text-xs text-ink-muted">
                {label}
                <input type="date" className={ledgerField} aria-label={label} value={ledger.filters[field] ?? ''}
                  onChange={e => ledger.filter({ [field]: e.target.value })} />
              </label>
            );
          })}
          <label className="flex flex-col gap-1 text-xs text-ink-muted">
            {t('wallet_admin.filter_reference')}
            <input
              className={ledgerField}
              aria-label={t('wallet_admin.filter_reference')}
              aria-invalid={invalidReference}
              value={reference}
              onChange={e => {
                const value = e.target.value;
                setReference(value);
                if (validLedgerReference(value.trim())) ledger.filter({ reference: value.trim() });
              }}
            />
            {invalidReference && <span role="alert" className="text-red-700">{t('wallet_admin.invalid_reference')}</span>}
          </label>
          <button type="button" className={ledgerField} onClick={() => {
            setReference('');
            ledger.filter({ type: undefined, status: undefined, dateFrom: '', dateTo: '', reference: '' });
          }}>
            {t('wallet_admin.clear_filters')}
          </button>
        </div>
      )}

      {tab === 'recharges' && (
        <DataTable<RechargeRow>
          columns={rechargeColumns}
          rows={pending.rows}
          keyField="id"
          loading={pending.loading}
          error={pending.error}
          onRetry={pending.refresh}
          empty={{
            icon: CheckCircle2,
            tone: 'success',
            title: t('wallet_admin.empty_recharges_title', { defaultValue: 'Sin recargas pendientes' }),
            body: t('wallet_admin.empty_recharges_body', { defaultValue: 'Ningún usuario está esperando acreditación.' }),
          }}
          sort={pending.sort}
          onSortChange={pending.setSort}
          pagination={pending.pagination}
          pageSizes={PANEL_PAGE_SIZES}
          onPaginationChange={pending.paginate}
          rowActions={can('money.act') ? [
            {
              label: t('wallet_admin.action_approve', { defaultValue: 'Aprobar' }),
              onClick: (r) => {
                if (processing !== r.id) openDecision(r, 'approved');
              },
            },
            {
              label: t('wallet_admin.action_reject', { defaultValue: 'Rechazar' }),
              tone: 'danger',
              onClick: (r) => {
                if (processing !== r.id) openDecision(r, 'rejected');
              },
            },
          ] : undefined}
        />
      )}

      {tab === 'ledger' && (
        <DataTable<LedgerTransaction>
          columns={ledgerColumns}
          rows={ledger.rows}
          keyField="id"
          loading={ledger.loading}
          error={ledger.error}
          onRetry={ledger.refresh}
          empty={{
            icon: Inbox,
            title: t('wallet_admin.empty_ledger_title', { defaultValue: 'Sin movimientos' }),
            body: t('wallet_admin.empty_ledger_body', { defaultValue: 'Todavía no hay transacciones registradas en el libro mayor.' }),
          }}
          sort={ledger.sort}
          onSortChange={ledger.setSort}
          pagination={ledger.pagination}
          pageSizes={PANEL_PAGE_SIZES}
          onPaginationChange={ledger.paginate}
        />
      )}

      <AdminConfirmModal
        open={decision !== null}
        title={decision?.kind === 'approved'
          ? t('wallet_admin.approve_recharge_title', { defaultValue: 'Aprobar recarga' })
          : t('wallet_admin.reject_recharge_title', { defaultValue: 'Rechazar recarga' })}
        message={decision?.kind === 'approved'
          ? t('wallet_admin.approve_recharge_msg', {
            amount: formatTriciCoin(decision.row.amount),
            user: decision.row.user_name || '—',
            defaultValue: '¿Confirmas acreditar {{amount}} a {{user}}? Esta acción acredita el saldo al usuario.',
          })
          : t('wallet_admin.reject_recharge_msg', { defaultValue: 'Cuéntanos el motivo del rechazo (el usuario lo va a ver).' })}
        variant={decision?.kind === 'rejected' ? 'danger' : undefined}
        inputValue={decision?.kind === 'rejected' ? decision.reason : undefined}
        onInputChange={decision?.kind === 'rejected'
          ? (val) => setDecision((prev) => (prev ? { ...prev, reason: val } : prev))
          : undefined}
        inputPlaceholder={decision?.kind === 'rejected'
          ? t('wallet_admin.reject_reason_placeholder', { defaultValue: 'Motivo del rechazo' })
          : undefined}
        onConfirm={confirmDecision}
        onCancel={closeDecision}
      />
    </div>
  );
}
