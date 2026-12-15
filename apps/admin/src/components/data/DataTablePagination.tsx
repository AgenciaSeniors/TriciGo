'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

export type PaginationState = {
  page: number; // zero-indexed
  pageSize: number;
  /** Total rows across pages, when known. */
  total?: number;
  /** Whether a row exists beyond the current page, when the total is unknown. */
  hasMore?: boolean;
};

type Props = {
  state: PaginationState;
  onChange: (next: PaginationState) => void;
  /** Shown above the controls, e.g. "6 viajes". Optional. */
  summaryLabel?: (args: { from: number; to: number; total?: number }) => string;
  pageSizes?: number[];
  loading?: boolean;
};

export const ADMIN_PAGE_SIZES = [10, 20, 25, 50, 100];

const buttonClass = 'inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2 text-ink-muted transition-colors hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line';

export function DataTablePagination({
  state,
  onChange,
  summaryLabel,
  pageSizes,
  loading,
}: Props) {
  const { t } = useTranslation('admin');
  const { page, pageSize, total, hasMore } = state;
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total ?? Infinity, (page + 1) * pageSize);
  const totalPages = total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize));

  const canPrev = !loading && page > 0;
  const canNext = !loading && (totalPages === undefined ? Boolean(hasMore) : page + 1 < totalPages);
  const pageSizeLabel = t('pagination.page_size', { defaultValue: 'Por página' });

  let summary: string;
  if (summaryLabel) summary = summaryLabel({ from, to, total });
  else if (total === 0) summary = t('pagination.empty', { defaultValue: 'Sin resultados' });
  else if (total !== undefined) {
    summary = t('pagination.range', { from, to, total, defaultValue: '{{from}} a {{to}} de {{total}}' });
  } else {
    summary = `${t('common.page', { defaultValue: 'Página' })} ${page + 1}`;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-[12px] text-ink-muted">
      <div className="flex items-center gap-3">
        <span className="font-mono tabular" aria-live="polite" data-tabular>
          {summary}
        </span>
        {!!pageSizes?.length && total !== 0 && (
          <label className="inline-flex items-center gap-1.5">
            <span className="text-ink-subtle">{pageSizeLabel}</span>
            <select
              value={pageSize}
              aria-label={pageSizeLabel}
              disabled={loading}
              onChange={(e) => onChange({ page: 0, pageSize: Number(e.target.value), total })}
              className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[12px] text-ink focus:border-primary-500 focus:outline-none"
            >
              {pageSizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange({ ...state, page: page - 1 })}
          disabled={!canPrev}
          className={buttonClass}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {t('common.previous')}
        </button>
        {totalPages !== undefined && (
          <span className="px-2 text-center font-mono text-[11px] text-ink-muted" data-tabular>
            {page + 1} / {totalPages}
          </span>
        )}
        <button
          type="button"
          onClick={() => onChange({ ...state, page: page + 1 })}
          disabled={!canNext}
          className={buttonClass}
        >
          {t('common.next')}
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
