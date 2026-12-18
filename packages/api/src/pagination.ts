export interface PanelPageResult<Row> {
  rows: Row[];
  total: number | null;
  hasMore: boolean;
  /** The rides list searched only addresses and codes (00776 missing): its total is unknown. */
  limitedSearch?: boolean;
}

export interface PanelPageOptions<Filters, Key extends string = string> {
  page: number;
  pageSize: number;
  sort?: { columnId: Key; direction: 'asc' | 'desc' } | null;
  filters?: Filters;
  now?: number;
}

export const exactHead = { count: 'exact', head: true } as const;

export async function exactTotal(
  build: () => PromiseLike<{ count: number | null; error: unknown }> & {
    abortSignal(signal: AbortSignal): PromiseLike<{ count: number | null; error: unknown }>;
  },
  signal?: AbortSignal,
): Promise<number | null> {
  try {
    if (signal?.aborted) return null;
    const query = build();
    const { count, error } = await (signal ? query.abortSignal(signal) : query);
    return !signal?.aborted && !error && count != null && Number.isSafeInteger(count) && count >= 0 ? count : null;
  } catch {
    return null;
  }
}

interface PageQuery {
  order(key: string, options: { ascending: boolean; nullsFirst?: boolean }): PageQuery;
  range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: unknown }>;
}

/** One inclusive extra row determines navigation independently of optional counts. */
export async function readPage<Row>(
  query: PageQuery,
  options: PanelPageOptions<unknown>,
  keys: readonly [string, ...string[]],
  map: (row: Record<string, unknown>) => Row = row => row as Row,
  defaultSize = 20,
): Promise<PanelPageResult<Row>> {
  const size = [20, 50, 100].includes(options.pageSize) ? options.pageSize : defaultSize;
  const offset = options.page * size;
  const from = Number.isSafeInteger(options.page) && options.page >= 0 && Number.isSafeInteger(offset + size) ? offset : 0;
  const sort = options.sort;
  const valid = sort && keys.includes(sort.columnId) && (sort.direction === 'asc' || sort.direction === 'desc');
  const key = valid ? sort.columnId : keys[0];
  const ascending = valid ? sort.direction === 'asc' : keys[0] === 'service_type';
  const { data, error } = await query
    .order(key, { ascending, nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + size);
  if (error) throw error;
  const rows = (data ?? []) as Record<string, unknown>[];
  return { rows: rows.slice(0, size).map(map), hasMore: rows.length > size, total: null };
}
