'use client';

import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUp, ArrowDown, ArrowUpDown, Inbox, ListEnd, SearchX } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { TableSkeleton } from './TableSkeleton';
import { DataEmptyState } from './DataEmptyState';
import { DataTablePagination, type PaginationState } from './DataTablePagination';

export type DataColumn<T> = {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sortKey?: string;
  sortHint?: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  /** Pins the last column when its cells contain custom actions. */
  stickyRight?: boolean;
  /** Limits text width on desktop. Provide the title text when the cell renders JSX. */
  truncate?: { maxWidth: string; text?: (row: T) => string | null | undefined };
  /** Below this breakpoint, column is hidden on desktop table. Rendered in card view as a label/value pair unless `hideInCard` is true. */
  hideBelow?: 'sm' | 'md' | 'lg' | 'xl';
  /** Drop from the mobile card layout entirely */
  hideInCard?: boolean;
  /** Marks the column whose value is shown as the card title on mobile */
  primary?: boolean;
  /** Marks the column whose value is shown as the card subtitle on mobile */
  secondary?: boolean;
  /** Uses mono font and tabular-nums (IDs, prices, codes) */
  mono?: boolean;
  /** Override label used above the value in the mobile card view. Defaults to `header`. */
  cardLabel?: ReactNode;
};

export type SortState = {
  columnId: string;
  direction: 'asc' | 'desc';
};

type Action<T> = {
  label: string;
  onClick: (row: T) => void;
  /** 'primary' is for the action a row is usually opened for, like "Asistir" on an active ride. */
  tone?: 'default' | 'danger' | 'primary';
  /** Rows where this returns false don't get the action. Omitted: every row gets it. */
  visible?: (row: T) => boolean;
  /** Screen-reader name when the label alone repeats on every row. */
  ariaLabel?: (row: T) => string;
};

// Light: -700 on the /10 tint is 4.6:1 even over the row hover; the button's own /15
// hover drops it to 4.35:1, so the text goes to -800 there (6.0:1). Dark keeps -400 (≥5.4:1).
const PRIMARY_ACTION =
  'bg-primary-500/10 text-primary-700 hover:bg-primary-500/15 hover:text-primary-800 dark:text-primary-400 dark:hover:text-primary-400';

/**
 * A click anywhere in a row that opens something is a click on its link: except on the row's own
 * controls, and at the end of selecting its text (support copies phone numbers from the lists).
 */
function openRow(event: MouseEvent<HTMLElement>) {
  if ((event.target as Element).closest('a, button, input, select, textarea, label')) return;
  if (String(window.getSelection() ?? '')) return;
  event.currentTarget.querySelector<HTMLElement>('[data-row-open]')?.click();
}

function visibleActions<T>(actions: Action<T>[] | undefined, row: T): Action<T>[] {
  return actions ? actions.filter((a) => !a.visible || a.visible(row)) : [];
}

type Props<T> = {
  columns: DataColumn<T>[];
  rows: T[];
  keyField: keyof T;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;

  /** What to say when the list has nothing at all. «No filters match» and «not read» are not this. */
  empty?: {
    icon: Parameters<typeof DataEmptyState>[0]['icon'];
    title: string;
    body?: ReactNode;
    action?: Parameters<typeof DataEmptyState>[0]['action'];
    tone?: Parameters<typeof DataEmptyState>[0]['tone'];
  };

  /**
   * A filter or a search is on. With no rows, the list says that nothing matches it and offers to
   * clear it: «Sin reseñas aún» would be false (TG-15). A page with its own filtered text can
   * keep passing it in `empty`.
   */
  filtered?: boolean;
  onClearFilters?: () => void;

  /** Navigation or callback when a row is clicked. The primary column carries the link or the button. */
  rowHref?: (row: T) => string;
  onRowClick?: (row: T) => void;

  /** Extra actions rendered at the end of each row (desktop) and inside cards (mobile) */
  rowActions?: Action<T>[];

  /** Optional sort state (controlled) */
  sort?: SortState | null;
  onSortChange?: (next: SortState) => void;

  /** Pagination state (controlled). If omitted, pagination footer is hidden. */
  pagination?: PaginationState;
  onPaginationChange?: (next: PaginationState) => void;
  /**
   * Page sizes for the «Por página» selector. Opt-in: only a page whose query uses the chosen
   * size passes them (ADMIN_PAGE_SIZES); without them the list has a fixed size and no selector.
   */
  pageSizes?: number[];

  /** When true, the <thead> sticks to the top of its scroll container */
  stickyHeader?: boolean;

  /** Dense (row height ~40px) vs comfortable (~52px). Default: comfortable. */
  density?: 'comfortable' | 'dense';

  className?: string;
};

const HIDE_CLASSES: Record<NonNullable<DataColumn<unknown>['hideBelow']>, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
  xl: 'hidden xl:table-cell',
};

export const STICKY_ACTION_CELL = 'sticky right-0 z-10 bg-surface-elevated shadow-[-1px_0_0_rgb(var(--line))]';

function alignClass(a?: DataColumn<unknown>['align']) {
  return a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left';
}

export function DataTable<T>({
  columns,
  rows,
  keyField,
  loading,
  error,
  onRetry,
  empty,
  filtered,
  onClearFilters,
  rowHref,
  onRowClick,
  rowActions,
  sort,
  onSortChange,
  pagination,
  onPaginationChange,
  pageSizes = [],
  stickyHeader,
  density = 'comfortable',
  className = '',
}: Props<T>) {
  const { t } = useTranslation('admin');
  const isInteractive = Boolean(rowHref || onRowClick);
  const padY = density === 'dense' ? 'py-2' : 'py-3.5';
  const primaryCol = columns.find((c) => c.primary) ?? columns[0];
  const secondaryCol = columns.find((c) => c.secondary);

  const detailCols = columns.filter(
    (c) => !c.primary && !c.secondary && !c.hideInCard,
  );

  const sortedColumn = sort && onSortChange ? columns.find((col) => col.sortKey === sort.columnId) : undefined;
  const renderHeader = (col: DataColumn<T>) => {
    const sortable = Boolean(col.sortKey) && Boolean(onSortChange);
    // Sort by the declared sortKey (a real row property), not the display id.
    // With col.id, a column like rides' Tarifa (id 'fare', sortKey
    // 'estimated_fare_cup') emitted a columnId that isn't a row key and the
    // consumer's `row[sort.columnId]` sort was a silent no-op.
    const sortId = col.sortKey ?? col.id;
    const active = col === sortedColumn;
    const Icon = active ? (sort!.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;

    const content = (
      <span className={`flex items-center gap-1 ${sortable ? 'cursor-pointer select-none' : ''} ${alignClass(col.align)} ${col.align === 'right' ? 'justify-end' : col.align === 'center' ? 'justify-center' : ''}`}>
        <span>{col.header}</span>
        {sortable && (
          <Icon className={`h-3 w-3 shrink-0 ${active ? 'text-ink' : 'text-ink-subtle'}`} strokeWidth={2} aria-hidden="true" />
        )}
      </span>
    );

    if (!sortable) return content;
    return (
      <button
        type="button"
        // The column's name is the button's name; the hint only adds to it. As the name, it hid
        // which column it was.
        title={col.sortHint}
        onClick={() => {
          const next: SortState =
            active && sort?.direction === 'asc'
              ? { columnId: sortId, direction: 'desc' }
              : { columnId: sortId, direction: 'asc' };
          onSortChange!(next);
        }}
        className="inline-flex w-full"
      >
        {content}
      </button>
    );
  };

  // The primary column opens the row: a real link (or button), so the keyboard reaches it.
  const opener = (row: T, content: ReactNode, look: string) => {
    if (rowHref) {
      return <Link href={rowHref(row)} prefetch={false} data-row-open="" className={look}>{content}</Link>;
    }
    if (onRowClick) {
      return <button type="button" onClick={() => onRowClick(row)} data-row-open="" className={`text-left ${look}`}>{content}</button>;
    }
    return content;
  };

  const showTable = !loading && !error;
  const nothing = showTable && rows.length === 0;
  // Four different things, never one text for all: not read (the banner above), past the end, no
  // match, and nothing at all.
  const pastTheEnd = Boolean(pagination && pagination.page > 0 && onPaginationChange);
  const emptyState: Parameters<typeof DataEmptyState>[0] = pastTheEnd
    ? {
        icon: ListEnd,
        title: t('pagination.no_more_title'),
        body: t('pagination.no_more_body'),
        action: { label: t('pagination.first_page'), onClick: () => onPaginationChange!({ ...pagination!, page: 0 }) },
      }
    : filtered
      ? {
          icon: SearchX,
          title: t('filters.none_match_title'),
          body: t('filters.none_match_body'),
          action: onClearFilters ? { label: t('filters.clear_all'), onClick: onClearFilters } : undefined,
        }
      : empty ?? { icon: Inbox, title: t('common.nothing_yet') };

  return (
    <div className={`admin-card flex min-w-0 flex-col overflow-hidden ${className}`}>
      {error && (
        <AdminErrorBanner title={t('common.load_error')} message={error} onRetry={onRetry} attached />
      )}

      {loading && (
        <div className="px-3 py-2 md:px-0">
          <TableSkeleton columns={columns} rowCount={pagination?.pageSize ? Math.min(pagination.pageSize, 8) : 6} />
        </div>
      )}

      {nothing && (
        <div className="px-5 py-2">
          <DataEmptyState {...emptyState} />
        </div>
      )}

      {showTable && rows.length > 0 && (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <div className={`relative isolate w-full overflow-x-auto ${stickyHeader ? 'max-h-[70vh]' : ''}`}>
              <table className="w-full border-separate border-spacing-0">
                <thead className={stickyHeader ? 'sticky top-0 z-20 bg-surface-elevated' : ''}>
                  <tr>
                    {columns.map((col) => (
                      <th
                        key={col.id}
                        scope="col"
                        aria-sort={col === sortedColumn ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                        className={`border-b border-line px-4 py-2.5 text-left font-mono text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-ink-subtle ${col.hideBelow ? HIDE_CLASSES[col.hideBelow] : ''} ${alignClass(col.align)} ${col.stickyRight ? STICKY_ACTION_CELL : ''}`}
                        style={col.width ? { width: col.width } : undefined}
                      >
                        {renderHeader(col)}
                      </th>
                    ))}
                    {rowActions && rowActions.length > 0 && (
                      <th scope="col" className={`${STICKY_ACTION_CELL} w-[1%] border-b border-line px-4 py-2.5`}>
                        <span className="sr-only">{t('common.actions')}</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => {
                    const rowKey = String(row[keyField]);
                    const baseCls = `transition-colors ${isInteractive ? 'cursor-pointer hover:bg-surface-sunken/60' : ''}`;
                    const cells = (
                      <>
                        {columns.map((col) => {
                          const content = col.cell(row);
                          const title = col.truncate && (col.truncate.text?.(row) ??
                            (typeof content === 'string' || typeof content === 'number' ? String(content) : undefined));
                          return (
                            <td
                              key={col.id}
                              title={title}
                              className={`
                                border-b border-line px-4 ${padY}
                                text-[0.8125rem] text-ink
                                ${col.mono ? 'font-mono tabular' : ''}
                                ${col.hideBelow ? HIDE_CLASSES[col.hideBelow] : ''}
                                ${alignClass(col.align)}
                                ${col.stickyRight ? STICKY_ACTION_CELL : ''}
                                ${i === rows.length - 1 ? 'border-b-0' : ''}
                              `}
                            >
                              {(() => {
                                const shown = col.truncate
                                  ? <div className="truncate" style={{ maxWidth: col.truncate.maxWidth }}>{content}</div>
                                  : content;
                                return col === primaryCol ? opener(row, shown, 'block') : shown;
                              })()}
                            </td>
                          );
                        })}
                        {rowActions && rowActions.length > 0 && (
                          <td className={`${STICKY_ACTION_CELL} border-b border-line px-2 ${padY} text-right ${i === rows.length - 1 ? 'border-b-0' : ''}`}>
                            <div className="flex justify-end gap-1">
                              {visibleActions(rowActions, row).map((a, ai) => (
                                <button
                                  key={ai}
                                  type="button"
                                  onClick={() => a.onClick(row)}
                                  aria-label={a.ariaLabel?.(row)}
                                  className={`min-h-7 whitespace-nowrap rounded-md px-2 py-1 text-[0.6875rem] transition-colors ${
                                    a.tone === 'danger'
                                      ? 'font-medium text-red-700 hover:bg-red-500/10 dark:text-red-400'
                                      : a.tone === 'primary'
                                        ? `font-semibold ${PRIMARY_ACTION}`
                                        : 'font-medium text-ink-muted hover:bg-surface-sunken hover:text-ink'
                                  }`}
                                >
                                  {a.label}
                                </button>
                              ))}
                            </div>
                          </td>
                        )}
                      </>
                    );

                    return (
                      <tr key={rowKey} className={baseCls} onClick={isInteractive ? openRow : undefined}>
                        {cells}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Phones: one card per row. What opens it is the link on its title, stretched over the
              card; the card's other controls sit above it, so none of them is inside a link. */}
          <ul className="divide-y divide-line md:hidden">
            {rows.map((row) => {
              const cardActions = visibleActions(rowActions, row);
              return (
                <li
                  key={String(row[keyField])}
                  className={`relative flex flex-col gap-2 px-4 py-3 [overflow-wrap:anywhere] ${isInteractive
                    ? 'transition-colors hover:bg-surface-sunken/60 [&_:is(a,button):not([data-row-open])]:relative [&_:is(a,button):not([data-row-open])]:z-10'
                    : ''}`}
                >
                  <div>
                    {primaryCol && (
                      <div className={`text-sm font-medium text-ink ${primaryCol.mono ? 'font-mono tabular' : ''}`}>
                        {opener(row, primaryCol.cell(row), 'block w-full after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-500')}
                      </div>
                    )}
                    {secondaryCol && (
                      <div className={`mt-0.5 text-xs text-ink-muted ${secondaryCol.mono ? 'font-mono tabular' : ''}`}>
                        {secondaryCol.cell(row)}
                      </div>
                    )}
                  </div>
                  {detailCols.length > 0 && (
                    // As many columns as fit: with enlarged text the values take the whole card
                    // instead of being cut in half of it.
                    <dl className="mt-1 grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-x-4 gap-y-1.5 text-xs">
                      {detailCols.map((col) => (
                        <div key={col.id} className={`flex min-w-0 flex-col ${col.stickyRight ? 'col-span-full' : ''}`}>
                          <dt className="font-mono text-[0.625rem] uppercase tracking-[0.12em] text-ink-subtle">
                            {col.cardLabel ?? col.header}
                          </dt>
                          <dd className={`text-ink ${col.mono ? 'font-mono tabular' : ''}`}>
                            {col.cell(row)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {cardActions.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-2 pt-1">
                      {cardActions.map((a, ai) => (
                        <button
                          key={ai}
                          type="button"
                          onClick={() => a.onClick(row)}
                          aria-label={a.ariaLabel?.(row)}
                          className={`inline-flex min-h-11 max-w-full items-center rounded-full border px-4 py-1 text-left text-xs ${
                            a.tone === 'danger'
                              ? 'border-red-500/30 font-medium text-red-700 dark:text-red-400'
                              : a.tone === 'primary'
                                ? `border-primary-500/30 font-semibold ${PRIMARY_ACTION}`
                                : 'border-line font-medium text-ink-muted hover:text-ink'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {pagination && onPaginationChange && (
        // `error` means the rows were not read, so the footer must not call the list empty or count it.
        <DataTablePagination
          state={pagination}
          onChange={onPaginationChange}
          pageSizes={pageSizes}
          loading={loading}
          failed={Boolean(error)}
        />
      )}
    </div>
  );
}
