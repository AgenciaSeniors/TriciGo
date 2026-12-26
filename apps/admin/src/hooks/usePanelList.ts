import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PanelPageOptions, PanelPageResult } from '@tricigo/api';
import { getErrorMessage } from '@tricigo/utils';
import { usePanelRole } from '@/lib/panelRole';
import type { PaginationState } from '@/components/data/DataTablePagination';
import type { SortState } from '@/components/data/DataTable';

export const PANEL_PAGE_SIZES = [20, 50, 100];

interface PanelListState<Filters, SortKey extends string> extends PanelPageOptions<Filters, SortKey> {
  filters: Filters;
  revision: number;
  recover: boolean;
}

type Metadata<T> = (signal: AbortSignal) => Promise<T | null>;

// Some transports do not settle on abort. Expire the value even in that case.
async function metadata<T>(load: Metadata<T>, parent: AbortSignal): Promise<T | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener('abort', abort);
  const timer = setTimeout(abort, 8000);
  try {
    return await Promise.race([
      new Promise<null>(resolve => controller.signal.addEventListener('abort', () => resolve(null))),
      load(controller.signal),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
  }
}

/** Give each independent card its own deadline and query identity. */
/** undefined: still asking; null: it could not be read. They are not the same thing to say (TG-15). */
export function usePanelAnswer<T>(load: Metadata<T>, revision: number | string = 0, enabled = true) {
  const { role } = usePanelRole();
  const key = useMemo(() => ({ load, revision, role, enabled }), [load, revision, role, enabled]);
  const [result, setResult] = useState<{ key: typeof key; value: T | null }>();
  useEffect(() => {
    if (!key.enabled) return;
    const controller = new AbortController();
    void metadata(key.load, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ key, value });
    });
    return () => controller.abort();
  }, [key]);
  return result?.key === key ? result.value : undefined;
}

/** The answer, or null while there is none, whatever the reason. */
export function usePanelMetadata<T>(load: Metadata<T>, revision = 0, enabled = true): T | null {
  return usePanelAnswer(load, revision, enabled) ?? null;
}

export function usePanelList<Filters, Row>(
  initial: Filters,
  getPage: (input: PanelPageOptions<Filters>) => Promise<PanelPageResult<Row>>,
  getTotal: (filters: Filters, signal: AbortSignal, now: number) => Promise<number | null>,
  { pageSize = 20, enabled = true, initialSort = { columnId: 'created_at', direction: 'desc' } }:
    { pageSize?: number; enabled?: boolean; initialSort?: SortState } = {},
) {
  const { role } = usePanelRole();
  const [state, setState] = useState<PanelListState<Filters, string>>({
    filters: initial, page: 0, pageSize, sort: initialSort, revision: 0, recover: false,
  });
  const query = useMemo(() => ({ ...state, now: Date.now(), role, enabled }), [state, role, enabled]);
  // `failed` survives dismissing the alert: only the next successful read clears it (TG-216).
  const [result, setResult] = useState<PanelPageResult<Row> & { query: typeof query; error?: string; failed?: boolean }>();
  const current = result?.query === query ? result : undefined;

  useEffect(() => {
    if (!query.enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const offset = query.page * query.pageSize;
    let page: PanelPageResult<Row> | undefined;
    let total: number | null = null;
    let retried = false;

    function publish() {
      if (signal.aborted || !page) return;
      // A limited search (rides list without 00776) never shows a count: it is not for these rows.
      if (page.limitedSearch) total = null;
      const end = offset + page.rows.length;
      if (total !== null && (page.hasMore ? end >= total : end < total || (page.rows.length > 0 && end > total))) {
        total = null;
        if (!retried) {
          retried = true;
          void count();
        }
      }
      if (query.recover && query.page > 0 && !page.rows.length) {
        const target = total === null ? query.page - 1 : Math.max(0, Math.ceil(total / query.pageSize) - 1);
        setState(prev => prev === state ? { ...prev, page: target, recover: false } : prev);
        return;
      }
      setResult({ query, ...page, total });
    }

    async function count() {
      total = await metadata(s => getTotal(query.filters, s, query.now), signal);
      publish();
    }

    async function loadRows() {
      try {
        page = await getPage(query);
        publish();
      } catch (error) {
        if (!signal.aborted) setResult({ query, rows: [], total: null, hasMore: false, error: getErrorMessage(error), failed: true });
      }
    }

    void loadRows();
    void count();
    return () => controller.abort();
  }, [query, state, getPage, getTotal]);

  const filter = useCallback((patch: Partial<Filters>) => {
    setState(prev => ({ ...prev, filters: { ...prev.filters, ...patch }, page: 0, recover: false }));
  }, []);
  const setSort = useCallback((sort: SortState | null) => {
    setState(prev => ({ ...prev, sort, page: 0, recover: false }));
  }, []);
  const paginate = useCallback(({ page, pageSize }: PaginationState) => {
    setState(prev => ({ ...prev, page: pageSize === prev.pageSize ? page : 0, pageSize, recover: false }));
  }, []);
  const dismissError = useCallback(() => {
    setResult(prev => prev && { ...prev, error: undefined });
  }, []);
  const refresh = useCallback(() => {
    setState(prev => ({ ...prev, revision: prev.revision + 1, recover: true }));
  }, []);

  return {
    filters: state.filters, filter, sort: state.sort ?? null, setSort, refresh, dismissError, revision: state.revision,
    now: query.now, rows: current?.rows ?? [], error: current?.error ?? null, loading: enabled && !current,
    /** The last row read failed: rows are unknown, not empty. */
    failed: current?.failed ?? false,
    total: current?.total ?? null,
    limitedSearch: current?.limitedSearch ?? false,
    pagination: {
      page: state.page, pageSize: state.pageSize, total: current?.total ?? undefined,
      hasMore: current?.hasMore ?? false, rowCount: current?.rows.length ?? 0,
    },
    paginate,
  };
}
