'use client';

import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';

export type PaginationState = {
  page: number; // zero-indexed
  pageSize: number;
  /** Total rows across pages, when known. */
  total?: number;
  /** Supplied by lists using an inclusive lookahead. */
  rowCount?: number;
  hasMore?: boolean;
};

type Props = {
  state: PaginationState;
  onChange: (next: PaginationState) => void;
  /** Shown above the controls, e.g. "6 viajes". Optional. */
  summaryLabel?: (args: { from: number; to: number; total?: number }) => string;
  pageSizes?: number[];
  loading?: boolean;
  /**
   * The page read failed: the rows are unknown, not empty. The live region stays (so the next
   * successful read is announced) but says nothing, and the page position is hidden: «Sin
   * resultados» or a count would describe rows nobody read (TG-222). The buttons keep working.
   */
  failed?: boolean;
};

export const ADMIN_PAGE_SIZES = [10, 20, 25, 50, 100];

/**
 * «Anterior» and «Siguiente», in the lists and in the histories of the records. `aria-disabled` and
 * not `disabled`: the browser takes the focus away from a disabled button, so whoever turned a page
 * with the keyboard started again from the top of the panel while it loaded.
 */
export function PageButton({ to, disabled, onClick, label, children }: {
  to: 'previous' | 'next';
  disabled: boolean;
  onClick: () => void;
  /** The full name for a screen reader. Left out: the text of the button. */
  label?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) onClick(); }}
      className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-line px-[12px] text-ink-muted transition-colors hover:border-line-strong hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:border-line aria-disabled:hover:text-ink-muted lg:min-h-8 lg:px-[8px]"
    >
      {to === 'previous' && <ChevronLeft className="h-4 w-4" aria-hidden="true" />}
      {children}
      {to === 'next' && <ChevronRight className="h-4 w-4" aria-hidden="true" />}
    </button>
  );
}

export function DataTablePagination({
  state,
  onChange,
  summaryLabel,
  pageSizes,
  loading,
  failed,
}: Props) {
  const { t } = useTranslation('admin');
  const { page, pageSize, total, hasMore, rowCount } = state;
  const empty = rowCount === 0 || total === 0;
  const from = empty ? 0 : page * pageSize + 1;
  const to = empty ? 0 : Math.min(total ?? Infinity, page * pageSize + (rowCount ?? pageSize));
  const totalPages = total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize));

  const canPrev = page > 0 && (rowCount !== undefined || !loading);
  const canNext = !loading && (rowCount !== undefined || totalPages === undefined ? Boolean(hasMore) : page + 1 < totalPages);
  const pageSizeLabel = t('pagination.page_size', { defaultValue: 'Por página' });

  let summary: string;
  if (summaryLabel) summary = summaryLabel({ from, to, total });
  else if (empty) summary = t('pagination.empty', { defaultValue: 'Sin resultados' });
  else if (total !== undefined) {
    summary = t('pagination.range', { from, to, total, defaultValue: '{{from}} a {{to}} de {{total}}' });
  } else if (rowCount !== undefined) {
    summary = t('pagination.range_unknown', { from, to });
  } else {
    summary = `${t('common.page', { defaultValue: 'Página' })} ${page + 1}`;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-[16px] py-3 text-xs text-ink-muted sm:px-[20px]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono tabular" aria-live="polite" data-tabular>
          {failed || (loading && rowCount === 0) ? null : summary}
        </span>
        {!!pageSizes?.length && total !== 0 && (
          <label className="inline-flex items-center gap-1.5">
            <span className="text-ink-subtle">{pageSizeLabel}</span>
            <select
              value={pageSize}
              aria-label={pageSizeLabel}
              disabled={loading}
              onChange={(e) => onChange({ page: 0, pageSize: Number(e.target.value), total })}
              className="min-h-11 rounded-md border border-line bg-surface px-[6px] py-0.5 text-xs text-ink focus:border-primary-500 focus:outline-none lg:min-h-7"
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

      <div className="flex flex-wrap items-center gap-2 lg:gap-1">
        <PageButton to="previous" label={t('pagination.previous_page')} disabled={!canPrev} onClick={() => onChange({ ...state, page: page - 1 })}>
          {t('common.previous')}
        </PageButton>
        {!failed && totalPages !== undefined && page < totalPages && (
          <span className="px-[8px] text-center font-mono text-[0.6875rem] text-ink-muted" data-tabular>
            {page + 1} / {totalPages}
          </span>
        )}
        <PageButton to="next" label={t('pagination.next_page')} disabled={!canNext} onClick={() => onChange({ ...state, page: page + 1 })}>
          {t('common.next')}
        </PageButton>
      </div>
    </div>
  );
}
