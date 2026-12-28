'use client';

// ============================================================
// Admin · Wallet recharge receipts (Wallet v2 PR 9/9)
// ============================================================
// Read-only tab listing every wallet_receipts row (RLS grants admins
// full SELECT via the wallet_receipts_admin_all policy from PR 1).
// Each row links to the user, shows the USD/CUP breakdown + card
// brand, and offers a "Descargar PDF" button when the EF has already
// generated the file. Rows whose pdf_storage_path is NULL surface as
// "Pendiente" so admins know the EF hasn't processed them yet.
// ============================================================

import { useState, useCallback } from 'react';
import Link from 'next/link';
import { Download, RefreshCcw, Search, FileText } from 'lucide-react';
import { adminService } from '@tricigo/api/services/admin';
import { TRICICOIN_NAME, formatCUP, formatTRC, formatUSD } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AdminTableSkeleton } from '@/components/ui/AdminTableSkeleton';
import { AdminEmptyState } from '@/components/ui/AdminEmptyState';
import { STICKY_ACTION_CELL } from '@/components/data/DataTable';
import { DataTablePagination } from '@/components/data/DataTablePagination';
import { PANEL_PAGE_SIZES, usePanelList, usePanelMetadata } from '@/hooks/usePanelList';
import { formatAdminDate } from '@/lib/formatDate';
import { TestChip } from '@/components/ui/TestChip';

type ReceiptRow = Awaited<ReturnType<typeof adminService.getRecentReceipts>>[number];

// Receipt amounts arrive as numeric strings; these thin wrappers parse +
// guard NaN, then delegate to the canonical @tricigo/utils formatters so
// USD/CUP rendering stays consistent with the rest of the admin.
function formatUsd(value: string | number) {
  const n = typeof value === 'string' ? parseFloat(value) : value;
  return formatUSD(Number.isFinite(n) ? n : 0);
}

function formatCup(value: string | number) {
  const n = typeof value === 'string' ? parseFloat(value) : value;
  return formatCUP(Number.isFinite(n) ? n : 0);
}

// tc_credited is whole TriciCoin (1 TriciCoin = 1 CUP) stored as numeric with
// ".00", so it reads like the rest of the panel (TG-120). A
// row with a fraction (an old receipt) keeps its two decimals instead of
// being rounded away.
function formatTc(value: string | number) {
  const n = typeof value === 'string' ? parseFloat(value) : value;
  const amount = Number.isFinite(n) ? n : 0;
  // formatTRC keeps the sign: a balance never goes under 0, a receipt can.
  if (Number.isInteger(amount)) return formatTRC(amount);
  return `${amount.toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${TRICICOIN_NAME}`;
}

function capitalize(s: string | null) {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Two and four columns, and fewer when the text is enlarged: 8rem holds «COMPROBANTES» and its margins. */
const KPI_TILES =
  'grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(8rem,34%)),1fr))] gap-3 md:grid-cols-[repeat(auto-fit,minmax(min(100%,max(8rem,20%)),1fr))]';

export default function AdminReceiptsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();

  const [searchInput, setSearchInput] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);
  const { filters, filter, rows, error, loading, pagination, paginate, total, refresh, dismissError, revision } =
    usePanelList({ search: '' }, adminService.getReceiptsPage, adminService.getReceiptsTotal, { pageSize: 50 });
  const { search } = filters;
  const sums = usePanelMetadata(useCallback((signal: AbortSignal) =>
    adminService.getReceiptSums(filters, signal), [filters]), revision);
  const withPdf = usePanelMetadata(useCallback((signal: AbortSignal) =>
    adminService.getReceiptPdfTotal(filters, signal), [filters]), revision);
  const unavailable = t('pagination.total_unavailable');

  const handleDownload = async (row: ReceiptRow) => {
    if (!row.pdf_storage_path) return;
    setDownloading(row.id);
    try {
      const url = await adminService.getReceiptSignedUrl(row.pdf_storage_path);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast('error', t('receipts.download_failed', { defaultValue: 'No pudimos abrir el PDF' }));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-10 font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('receipts.eyebrow', { defaultValue: 'Wallet · cumplimiento' })}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('receipts.title', { defaultValue: 'Comprobantes emitidos' })}
          </h1>
          <p className="mt-0.5 text-12.5 text-ink-muted">
            {t('receipts.description', {
              defaultValue: 'Recibos PDF generados para cada recarga con tarjeta. Auditoría 7 años.',
            })}
          </p>
        </div>
        <button
          onClick={refresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-12.5 font-medium text-ink transition-colors hover:bg-surface-sunken"
        >
          <RefreshCcw className="h-3.5 w-3.5" />
          {t('common.refresh', { defaultValue: 'Refrescar' })}
        </button>
      </div>

      {/* KPIs */}
      <div className={KPI_TILES}>
        <div className="rounded-xl border border-line bg-surface p-[12px]">
          <p className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">{t('receipts.kpi_count', { defaultValue: 'Comprobantes' })}</p>
          <p className="mt-1 font-editorial text-page leading-none italic text-primary-500">{total ?? unavailable}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-[12px]">
          <p className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">{t('receipts.kpi_total_usd', { defaultValue: 'USD cobrado' })}</p>
          <p className="mt-1 font-editorial text-page leading-none italic text-ink">{sums ? formatUsd(sums.usd) : unavailable}</p>
          <p className="mt-1 text-11 text-ink-subtle">{t('test_accounts.excluded')}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-[12px]">
          <p className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">{t('receipts.kpi_total_tc', { defaultValue: 'TriciCoin acreditados' })}</p>
          <p className="mt-1 font-editorial text-page leading-none italic text-ink">{sums ? formatTc(sums.tc) : unavailable}</p>
          <p className="mt-1 text-11 text-ink-subtle">{t('test_accounts.excluded')}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-[12px]">
          <p className="font-mono text-10 uppercase tracking-[0.14em] text-ink-subtle">{t('receipts.kpi_with_pdf', { defaultValue: 'Con PDF' })}</p>
          <p className="mt-1 font-editorial text-page leading-none italic text-emerald-600">{withPdf === null ? unavailable : total === null ? withPdf : withPdf + '/' + total}</p>
        </div>
      </div>

      {/* Search + filters */}
      <form
        onSubmit={(e) => { e.preventDefault(); filter({ search: searchInput.trim() }); }}
        className="flex flex-wrap items-center gap-2"
      >
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t('receipts.search_placeholder', { defaultValue: 'Buscar por nº TG- o ID de transacción' })}
            className="h-9 w-full rounded-lg border border-line bg-surface pl-8 pr-3 text-12.5 text-ink focus:border-primary-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="h-9 rounded-lg border border-line bg-surface px-3 text-12.5 font-medium text-ink hover:bg-surface-sunken"
        >
          {t('common.search', { defaultValue: 'Buscar' })}
        </button>
        {search && (
          <button
            type="button"
            onClick={() => { setSearchInput(''); filter({ search: '' }); }}
            className="h-9 rounded-lg border border-line bg-surface px-3 text-12.5 text-ink-muted hover:bg-surface-sunken"
          >
            {t('common.clear', { defaultValue: 'Limpiar' })}
          </button>
        )}
      </form>

      {error && (
        <AdminErrorBanner message={error} onRetry={refresh} onDismiss={dismissError} />
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-sm min-w-[900px]">
          <thead className="bg-surface-sunken">
            <tr>
              <th className="text-left px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_no', { defaultValue: 'Nº' })}</th>
              <th className="text-left px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_user', { defaultValue: 'Usuario' })}</th>
              <th className="text-right px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_charged', { defaultValue: 'Cobrado' })}</th>
              <th className="text-right px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_fee', { defaultValue: 'Fee' })}</th>
              <th className="text-right px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_tc', { defaultValue: 'TriciCoin' })}</th>
              <th className="text-right px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_cup_eq', { defaultValue: 'CUP eq.' })}</th>
              <th className="text-left px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_card', { defaultValue: 'Tarjeta' })}</th>
              <th className="text-left px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_date', { defaultValue: 'Fecha' })}</th>
              <th className="text-left px-3 py-2 font-medium text-ink-muted text-12">{t('receipts.col_status', { defaultValue: 'PDF' })}</th>
              <th className={`${STICKY_ACTION_CELL} px-3 py-2 text-right text-12 font-medium text-ink-muted`}>{t('common.actions', { defaultValue: 'Acciones' })}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10}><AdminTableSkeleton rows={6} columns={10} /></td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={10}>
                <AdminEmptyState
                  icon={<FileText className="w-10 h-10 text-neutral-300 dark:text-neutral-500" />}
                  title={t('receipts.empty_title', { defaultValue: 'Sin comprobantes' })}
                  description={search
                    ? t('receipts.empty_search', { defaultValue: 'Ninguno coincide con la búsqueda.' })
                    : t('receipts.empty_body', { defaultValue: 'Las recargas con tarjeta completadas aparecerán aquí.' })}
                />
              </td></tr>
            ) : (
              rows.map((r) => {
                const isPending = !r.pdf_storage_path;
                return (
                  <tr key={r.id} className="border-b border-line/60 hover:bg-surface-sunken">
                    <td className="px-3 py-2 font-mono text-12 font-semibold text-ink">{r.receipt_no}</td>
                    <td className="px-3 py-2 text-ink">
                      <Link href={`/users/${r.user_id}`} title={r.user?.full_name ?? undefined} className="block max-w-48 truncate hover:underline">
                        {r.user?.full_name ?? '—'}
                      </Link>
                      {r.user?.is_test === true && <TestChip />}
                      {r.user?.email && (
                        <p title={r.user.email} className="max-w-48 truncate text-11 text-ink-muted">{r.user.email}</p>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right text-ink font-mono text-12">{formatUsd(r.usd_charged)}</td>
                    <td className="px-3 py-2 text-right text-ink-muted font-mono text-12">-{formatUsd(r.fee_usd)}</td>
                    <td className="px-3 py-2 text-right text-primary-700 dark:text-primary-600 font-mono text-12 font-semibold">{formatTc(r.tc_credited)}</td>
                    <td className="px-3 py-2 text-right text-ink-muted font-mono text-12">{formatCup(r.cup_equivalent)}</td>
                    <td className="px-3 py-2 text-ink text-12">
                      {r.card_brand && r.card_last4
                        ? <>{capitalize(r.card_brand)} <span className="font-mono text-ink-muted">•••• {r.card_last4}</span></>
                        : <span className="text-ink-subtle">—</span>}
                    </td>
                    <td className="px-3 py-2 text-ink-muted text-12">{formatAdminDate(r.created_at)}</td>
                    <td className="px-3 py-2">
                      {isPending ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-10 font-semibold uppercase text-amber-800">{t('receipts.status_pending', { defaultValue: 'Pendiente' })}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-10 font-semibold uppercase text-emerald-800">{t('receipts.status_ready', { defaultValue: 'Listo' })}</span>
                      )}
                    </td>
                    <td className={`${STICKY_ACTION_CELL} px-3 py-2 text-right`}>
                      <button
                        type="button"
                        onClick={() => handleDownload(r)}
                        disabled={isPending || downloading === r.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-11.5 font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label={`Descargar ${r.receipt_no}`}
                      >
                        <Download className="h-3 w-3" />
                        {downloading === r.id ? t('receipts.opening', { defaultValue: 'Abriendo…' }) : t('receipts.download', { defaultValue: 'PDF' })}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <DataTablePagination
        state={pagination}
        pageSizes={PANEL_PAGE_SIZES}
        onChange={paginate}
        loading={loading}
      />
    </div>
  );
}
