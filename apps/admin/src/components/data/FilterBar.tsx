'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Filter, Search, X } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { StatusBadge } from './StatusBadge';
import type { StatusDomain, StatusTone } from '@/lib/status-registry';

export type StatusTab<TId extends string = string> = {
  id: TId;
  label: string;
  count?: number;
  tone?: StatusTone;
  /** When set, the tab renders a StatusBadge on active state using this domain */
  domain?: StatusDomain;
  statusKey?: string;
};

type Props<TId extends string> = {
  /** Status tabs (e.g. "Todos · En curso · Completados · Cancelados"). Optional. */
  tabs?: StatusTab<TId>[];
  activeTab?: TId;
  onTabChange?: (id: TId) => void;

  /** Free-text search bound to an input */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
  };

  /** Additional filter controls rendered inside a collapsible panel */
  children?: ReactNode;

  /** Number of active filters (excluding tab/search) — shown as a badge on the Filtros button */
  activeFilterCount?: number;

  /** Optional action slot (right side) — e.g. "Exportar CSV" */
  actions?: ReactNode;

  /** Stays at the top of the page while the list scrolls. From lg up: on a phone it would take half the screen. */
  sticky?: boolean;

  className?: string;
};

const TONE_CLASS: Record<StatusTone, string> = {
  default: 'text-ink',
  primary: 'text-primary-700 dark:text-primary-400',
  success: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-800 dark:text-amber-400',
  danger: 'text-red-700 dark:text-red-400',
  info: 'text-sky-700 dark:text-sky-400',
};

export function FilterBar<TId extends string = string>({
  tabs,
  activeTab,
  onTabChange,
  search,
  children,
  activeFilterCount = 0,
  actions,
  sticky,
  className = '',
}: Props<TId>) {
  const { t } = useTranslation('admin');
  const [expanded, setExpanded] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const hasChildren = Boolean(children);

  const searchPlaceholder = search?.placeholder ?? t('common.search_placeholder', { defaultValue: 'Buscar…' });
  const searchAriaLabel = search?.placeholder ?? t('common.search', { defaultValue: 'Buscar' });

  return (
    <div
      className={`
        ${sticky ? 'lg:sticky lg:top-0 lg:z-20' : ''}
        rounded-2xl border border-line bg-surface-elevated/85 shadow-elev-1
        supports-[backdrop-filter]:bg-surface-elevated/70 supports-[backdrop-filter]:backdrop-blur-xl
        ${className}
      `}
    >
      {/* Top row: tabs + search + filters toggle + actions */}
      <div className="flex flex-wrap items-center gap-3 px-[16px] py-3">
        {tabs && tabs.length > 0 && (
          <nav
            aria-label={t('filters.status_filters_aria', { defaultValue: 'Filtros de estado' })}
            className="-mx-1 flex min-w-0 flex-1 basis-full flex-wrap items-center gap-1 px-[4px] xl:basis-0"
          >
            {tabs.map((tab) => {
              const active = tab.id === activeTab;
              const toneCls = active ? TONE_CLASS[tab.tone ?? 'default'] : 'text-ink-muted';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange?.(tab.id)}
                  aria-pressed={active}
                  className={`
                    inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border px-[12px] py-1.5 text-left text-xs font-medium transition-all lg:min-h-8
                    ${active
                      ? 'border-line-strong bg-surface shadow-elev-1'
                      : 'border-transparent hover:bg-surface-sunken'}
                    ${toneCls}
                  `}
                >
                  <span className="break-words">{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`rounded-full px-[6px] py-0.5 font-mono text-[0.625rem] ${
                        active ? 'bg-surface-sunken text-ink-muted' : 'bg-surface-sunken/70 text-ink-subtle'
                      }`}
                      data-tabular
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}

        {/* Search */}
        {search && (
          <div className="relative min-w-0 flex-[1_1_100%] sm:flex-[1_1_12rem] md:flex-[0_1_14rem]">
            <Search className="pointer-events-none absolute left-[10px] top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
            <input
              ref={searchInput}
              type="search"
              value={search.value}
              onChange={(e) => search.onChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchAriaLabel}
              // The room of the button that clears it only when there is something to clear: it cut the placeholder.
              className={`h-11 w-full rounded-full border border-line bg-surface pl-[32px] text-xs text-ink placeholder:text-ink-subtle focus:border-primary-500 focus:outline-none lg:h-8 ${search.value ? 'pr-[44px] lg:pr-[32px]' : 'pr-[12px]'} [&::-webkit-search-cancel-button]:hidden`}
            />
            {search.value && (
              <button
                type="button"
                onClick={() => {
                  searchInput.current?.focus();
                  search.onChange('');
                }}
                aria-label={t('common.clear_search', { defaultValue: 'Limpiar búsqueda' })}
                className="absolute right-0 top-1/2 inline-flex h-[44px] w-[44px] -translate-y-1/2 items-center justify-center rounded-full text-ink-subtle hover:text-ink lg:h-[32px] lg:w-[32px]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {/* Filters toggle */}
        {hasChildren && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-[16px] py-1.5 text-xs font-medium transition-colors lg:min-h-8 lg:px-[12px] ${
              activeFilterCount > 0
                ? 'border-primary-500/40 bg-primary-500/10 text-primary-700 dark:text-primary-400'
                : 'border-line bg-surface text-ink-muted hover:text-ink'
            }`}
          >
            <Filter className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{t('common.filters', { defaultValue: 'Filtros' })}</span>
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-primary-700 px-[6px] py-0.5 font-mono text-[0.625rem] font-semibold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>
        )}

        {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {/* Advanced filters panel */}
      {hasChildren && expanded && (
        <div className="border-t border-line px-[16px] py-3 animate-fade-in">{children}</div>
      )}
    </div>
  );
}

/**
 * Build a status-tab list with counts from a row-array. Example:
 *   const tabs = buildStatusTabs('ride', rides, ['searching','in_progress','completed'])
 */
export function buildStatusTabs<T extends { status: string }>(
  _domain: StatusDomain,
  rows: T[],
  keys: (keyof typeof StatusBadge | string)[],
  labels: Record<string, string>,
) {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return keys.map((k) => ({
    id: k as string,
    label: labels[k as string] ?? String(k),
    count: counts[k as string] ?? 0,
  }));
}
