'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Star, StarOff } from 'lucide-react';
import { createBrowserClient } from '@/lib/supabase-server';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage, havanaDayRangeUtc, havanaMidnightUtc } from '@tricigo/utils';
import { formatAdminDate } from '@/lib/formatDate';
import { REVIEW_TAG_LABEL, labelFor } from '@/lib/labels';
import type { Review } from '@tricigo/types';
import { useToast } from '@/components/ui/AdminToast';
import { DataTable, type DataColumn, type SortState } from '@/components/data/DataTable';
import { FilterBar, type StatusTab } from '@/components/data/FilterBar';
import { useRequestGuard } from '@/hooks/useRequestGuard';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { usePanelCan } from '@/lib/usePanelCan';
import { caseOpsService } from '@tricigo/api';
import { isOpsStaleError, opsErrorMessage } from '@/lib/opsErrors';
import { TestChip } from '@/components/ui/TestChip';

const PAGE_SIZE = 20;

type RatingFilter = 'all' | '5' | '4' | '3' | '2' | '1';

interface ReviewRow extends Review {
  reviewer_name?: string;
  reviewee_name?: string;
  /** TG-143: the reviewer or the reviewee is a test account. */
  involves_test?: boolean;
  tag_keys?: string[];
  is_featured?: boolean;
}

interface ReviewStats {
  total: number | null;
  average: number | null;
  today: number | null;
}

function Stars({ rating, ariaLabel }: { rating: number; ariaLabel: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={ariaLabel}>
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${
            i < rating ? 'fill-amber-400 text-amber-400' : 'fill-transparent text-ink-subtle'
          }`}
          strokeWidth={1.5}
        />
      ))}
    </span>
  );
}

export default function ReviewsPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { can } = usePanelCan();
  const canAct = can('moderation.act');
  // Featuring puts a review on the website: admins only (00673).
  const canFeature = can('reviews.feature');

  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [stats, setStats] = useState<ReviewStats | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState | null>({ columnId: 'created_at', direction: 'desc' });

  const RATING_TABS: StatusTab<RatingFilter>[] = useMemo(() => [
    { id: 'all', label: t('reviews.filter_all', { defaultValue: 'Todas' }) },
    { id: '5', label: '5 ★', tone: 'success' },
    { id: '4', label: '4 ★', tone: 'success' },
    { id: '3', label: '3 ★', tone: 'warning' },
    { id: '2', label: '2 ★', tone: 'warning' },
    { id: '1', label: '1 ★', tone: 'danger' },
  ], [t]);

  const beginStats = useRequestGuard();
  const fetchStats = useCallback(async () => {
    const current = beginStats();
    setStats(null);
    const supabase = createBrowserClient();
    // TG-143: the stats leave out reviews where either side is a test account (users.is_test,
    // there since 00488, so this works before 00777 too). The list keeps them, marked.
    const realOnly = (columns: string, head: boolean) => supabase
      .from('reviews')
      .select(`${columns}, reviewer:users!reviews_reviewer_id_fkey!inner(is_test), reviewee:users!reviews_reviewee_id_fkey!inner(is_test)`,
        head ? { count: 'exact', head: true } : undefined)
      .eq('reviewer.is_test', false)
      .eq('reviewee.is_test', false);
    const readCount = async (todayOnly: boolean) => {
      try {
        const query = realOnly('id', true);
        if (todayOnly) query.gte('created_at', havanaMidnightUtc().toISOString());
        const { count, error } = await query;
        return !error && count != null && Number.isSafeInteger(count) && count >= 0 ? count : null;
      } catch {
        return null;
      }
    };

    const readAverage = async (total: number) => {
      // A partial page cannot stand in for the whole collection. Keep the
      // server's row limit separate from the visible directory page size.
      let sum = 0;
      try {
        for (let offset = 0; offset < total; offset += 1000) {
          if (!current()) return null;
          const size = Math.min(1000, total - offset);
          const { data, error } = await realOnly('rating', false)
            .order('id', { ascending: true })
            .range(offset, offset + size - 1);
          if (error || !data || data.length !== size) return null;
          for (const { rating } of data as unknown as { rating: number }[]) {
            if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
            sum += rating;
          }
        }
        return sum / total;
      } catch {
        return null;
      }
    };

    const [total, today] = await Promise.all([readCount(false), readCount(true)]);
    if (!current()) return;
    const average = total ? await readAverage(total) : null;
    if (current()) setStats({ total, today, average });
  }, [beginStats]);

  const beginRequest = useRequestGuard();
  const fetchReviews = useCallback(async () => {
    const isLatest = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const supabase = createBrowserClient();
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE;

      let query = supabase
        .from('reviews')
        .select(
          `*,
          reviewer:users!reviews_reviewer_id_fkey(full_name, is_test),
          reviewee:users!reviews_reviewee_id_fkey(full_name, is_test)`,
        )
        .order('created_at', { ascending: false })
        .range(from, to);

      if (ratingFilter !== 'all') {
        query = query.eq('rating', parseInt(ratingFilter, 10));
      }
      // Date inputs are Havana calendar days; convert to UTC instants.
      if (dateFrom) query = query.gte('created_at', havanaDayRangeUtc(dateFrom).start.toISOString());
      if (dateTo) query = query.lt('created_at', havanaDayRangeUtc(dateTo).end.toISOString());

      const { data, error: dbError } = await query;
      if (!isLatest()) return;
      if (dbError) throw dbError;

      const pageRows = (data ?? []).slice(0, PAGE_SIZE);
      const reviewIds = pageRows.map((r: Record<string, unknown>) => r.id as string);
      let tagsMap: Record<string, string[]> = {};
      if (reviewIds.length > 0) {
        // Schema drift: review_tags was refactored from `tag_key TEXT` (FK to
        // review_tag_definitions.key) to `tag_id UUID` (FK to .id). The
        // textual key now lives only in review_tag_definitions.tag_key, so
        // we embed the parent row to read it. Without this, PostgREST
        // returns 400 ("column review_tags.tag_key does not exist") and
        // the page falls back to "No pudimos cargar las reseñas".
        const { data: tags } = await supabase
          .from('review_tags')
          .select('review_id, review_tag_definitions(tag_key)')
          .in('review_id', reviewIds);
        if (tags) {
          // PostgREST TypeScript types embed FKs as arrays even for to-one
          // relationships (the SDK can't tell statically). Cast through
          // unknown to a tolerant shape that accepts both array and single
          // — otherwise tsc fails:
          //   Type '{ tag_key: any; }[]' is not assignable to type 'string'.
          type EmbeddedTag = {
            review_id: string;
            review_tag_definitions:
              | { tag_key: string }
              | { tag_key: string }[]
              | null;
          };
          tagsMap = (tags as unknown as EmbeddedTag[]).reduce(
            (acc: Record<string, string[]>, tag: EmbeddedTag) => {
              const def = Array.isArray(tag.review_tag_definitions)
                ? tag.review_tag_definitions[0]
                : tag.review_tag_definitions;
              const key = def?.tag_key;
              if (!key) return acc;
              if (!acc[tag.review_id]) acc[tag.review_id] = [];
              acc[tag.review_id]!.push(key);
              return acc;
            },
            {},
          );
        }
      }

      const rows: ReviewRow[] = pageRows.map((r: Record<string, unknown>) => ({
        ...(r as unknown as Review),
        reviewer_name: (r.reviewer as { full_name?: string } | null)?.full_name ?? undefined,
        reviewee_name: (r.reviewee as { full_name?: string } | null)?.full_name ?? undefined,
        involves_test: (r.reviewer as { is_test?: boolean } | null)?.is_test === true
          || (r.reviewee as { is_test?: boolean } | null)?.is_test === true,
        tag_keys: tagsMap[(r as unknown as Review).id] ?? [],
        is_featured: (r as Record<string, unknown>).is_featured as boolean | undefined,
      }));

      if (!isLatest()) return;
      setReviews(rows);
      setHasMore((data?.length ?? 0) > PAGE_SIZE);
    } catch (err) {
      if (!isLatest()) return;
      setReviews([]);
      setHasMore(false);
      setError(getErrorMessage(err));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [beginRequest, page, ratingFilter, dateFrom, dateTo]);

  useEffect(() => {
    void fetchStats();
    return () => { beginStats(); };
  }, [fetchStats, beginStats]);

  useEffect(() => {
    void fetchReviews();
  }, [fetchReviews]);

  const handleToggleVisibility = async (review: ReviewRow) => {
    setActionLoading(review.id);
    try {
      const newVisibility = !review.is_visible;
      // Bound to what was on screen: the server refuses with review_changed if it moved.
      await caseOpsService.setReviewVisibility(review.id, newVisibility, review.is_visible);
      setReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, is_visible: newVisibility } : r)),
      );
      showToast('success', newVisibility
        ? t('reviews.toast_visible', { defaultValue: 'Reseña visible' })
        : t('reviews.toast_hidden', { defaultValue: 'Reseña ocultada' }));
    } catch (err) {
      showToast('error', opsErrorMessage(err, t));
      if (isOpsStaleError(err)) void fetchReviews();
    } finally {
      setActionLoading(null);
    }
  };

  const handleToggleFeatured = async (review: ReviewRow) => {
    setActionLoading(review.id);
    try {
      const supabase = createBrowserClient();
      const newFeatured = !review.is_featured;
      const { error: dbError } = await supabase
        .from('reviews')
        .update({ is_featured: newFeatured })
        .eq('id', review.id);
      if (dbError) throw dbError;
      setReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, is_featured: newFeatured } : r)),
      );
      showToast('success', newFeatured
        ? t('reviews.toast_featured', { defaultValue: 'Reseña destacada' })
        : t('reviews.toast_unfeatured', { defaultValue: 'Reseña sin destacar' }));
    } catch (err) {
      showToast('error', getErrorMessage(err));
    } finally {
      setActionLoading(null);
    }
  };

  const sortedReviews = useMemo(() => {
    if (!sort) return reviews;
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.columnId as keyof ReviewRow;
    return [...reviews].sort((a, b) => {
      const av = a[key] as unknown;
      const bv = b[key] as unknown;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
    });
  }, [reviews, sort]);

  const columns: DataColumn<ReviewRow>[] = useMemo(
    () => [
      {
        id: 'reviewer',
        truncate: {
          maxWidth: '13rem',
          text: (r) => `${r.reviewer_name ?? r.reviewer_id} → ${r.reviewee_name ?? r.reviewee_id}`,
        },
        header: t('reviews.col_from_to', { defaultValue: 'De → para' }),
        cell: (r) => (
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium text-ink">
                {r.reviewer_name ?? r.reviewer_id.substring(0, 8) + '…'}
              </span>
              {r.involves_test && <TestChip />}
            </span>
            <span className="truncate text-[11.5px] text-ink-muted">
              → {r.reviewee_name ?? r.reviewee_id.substring(0, 8) + '…'}
            </span>
          </span>
        ),
        primary: true,
      },
      {
        id: 'rating',
        header: t('reviews.col_stars', { defaultValue: 'Estrellas' }),
        cell: (r) => (
          <Stars
            rating={r.rating}
            ariaLabel={t('reviews.stars_aria', { defaultValue: `${r.rating} de 5 estrellas` }).replace('{n}', String(r.rating))}
          />
        ),
        sortKey: 'rating',
        width: '140px',
      },
      {
        id: 'comment',
        truncate: { maxWidth: '16rem', text: (r) => r.comment },
        header: t('reviews.col_comment', { defaultValue: 'Comentario' }),
        cell: (r) =>
          r.comment ? (
            <span className="block max-w-[260px] truncate text-ink-muted">{r.comment}</span>
          ) : (
            <span className="text-ink-subtle">—</span>
          ),
        hideBelow: 'md',
        secondary: true,
      },
      {
        id: 'tags',
        header: t('reviews.col_tags', { defaultValue: 'Etiquetas' }),
        cell: (r) =>
          (r.tag_keys ?? []).length > 0 ? (
            <span className="flex flex-wrap gap-1">
              {(r.tag_keys ?? []).slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-surface-sunken px-1.5 py-0.5 font-mono text-[9.5px] text-ink-muted"
                >
                  {labelFor(t, REVIEW_TAG_LABEL, tag)}
                </span>
              ))}
              {(r.tag_keys ?? []).length > 3 && (
                <span className="text-[10px] text-ink-subtle">+{(r.tag_keys ?? []).length - 3}</span>
              )}
            </span>
          ) : (
            <span className="text-ink-subtle">—</span>
          ),
        hideBelow: 'lg',
        width: '180px',
      },
      {
        id: 'status',
        header: t('reviews.col_status', { defaultValue: 'Estado' }),
        cell: (r) => (
          <span className="flex items-center gap-1">
            {r.is_visible ? (
              <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                {t('reviews.status_visible', { defaultValue: 'Visible' })}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-400">
                {t('reviews.status_hidden', { defaultValue: 'Oculta' })}
              </span>
            )}
            {r.is_featured && (
              <span className="inline-flex items-center rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                ★
              </span>
            )}
          </span>
        ),
        width: '150px',
      },
      {
        id: 'created_at',
        header: t('reviews.col_date', { defaultValue: 'Fecha' }),
        cell: (r) => <span className="text-ink-muted">{formatAdminDate(r.created_at)}</span>,
        sortKey: 'created_at',
        hideBelow: 'lg',
        width: '170px',
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('reviews.page_eyebrow', { defaultValue: 'Gente · reseñas' })}
          </p>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.02em] text-ink md:text-[30px]">
            {t('reviews.title', { defaultValue: 'Reseñas' })}
          </h1>
          <p className="mt-0.5 text-[12.5px] text-ink-muted">
            {canAct
              ? t('reviews.page_description', { defaultValue: 'Opiniones de pasajeros y conductores. Modera lo que se muestra y destaca lo mejor.' })
              : t('panel_view.reviews_page_body', { defaultValue: 'Lo que la gente dice de sus viajes: calificaciones, comentarios y etiquetas.' })}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label={t('reviews.kpi_total', { defaultValue: 'Total de reseñas' })} value={String(stats?.total ?? '—')} hint={t('test_accounts.excluded')} loading={stats === null} />
        <KpiCard
          label={t('reviews.kpi_average', { defaultValue: 'Promedio' })}
          value={stats?.average?.toFixed(1) ?? '—'}
          unit={stats?.average != null ? '★' : undefined}
          tone="warning"
          hint={t('test_accounts.excluded')}
          loading={stats === null}
        />
        <KpiCard label={t('reviews.kpi_today', { defaultValue: 'Hoy' })} value={String(stats?.today ?? '—')} hint={t('test_accounts.excluded')} tone="primary" loading={stats === null} />
      </div>

      {stats && (stats.total === null || stats.today === null || (stats.total > 0 && stats.average === null)) && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
          <span>{t('reviews.summary_incomplete')}</span>
          <button type="button" className="font-medium text-ink underline" onClick={() => void fetchStats()}>
            {t('common.retry')}
          </button>
        </div>
      )}

      <FilterBar<RatingFilter>
        tabs={RATING_TABS}
        activeTab={ratingFilter}
        onTabChange={(id) => {
          setRatingFilter(id);
          setPage(0);
        }}
        activeFilterCount={(dateFrom ? 1 : 0) + (dateTo ? 1 : 0)}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('reviews.filter_desde', { defaultValue: 'Desde' })}
            </span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(0);
              }}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
              {t('reviews.filter_hasta', { defaultValue: 'Hasta' })}
            </span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(0);
              }}
              className="h-9 rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink focus:border-primary-500 focus:outline-none"
            />
          </label>
        </div>
        {(dateFrom || dateTo) && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
                setPage(0);
              }}
              className="text-[11.5px] font-medium text-ink-muted hover:text-ink"
            >
              {t('reviews.clear_dates', { defaultValue: 'Limpiar fechas' })}
            </button>
          </div>
        )}
      </FilterBar>

      <DataTable<ReviewRow>
        columns={columns}
        rows={sortedReviews}
        keyField="id"
        loading={loading}
        error={error}
        onRetry={() => void fetchReviews()}
        empty={{
          icon: StarOff,
          title: t('reviews.empty_title', { defaultValue: 'Sin reseñas aún' }),
          body: t('reviews.empty_body', { defaultValue: 'Cuando lleguen las primeras opiniones, van a aparecer aquí.' }),
        }}
        filtered={ratingFilter !== 'all' || Boolean(dateFrom || dateTo)}
        onClearFilters={() => {
          setRatingFilter('all');
          setDateFrom('');
          setDateTo('');
          setPage(0);
        }}
        sort={sort}
        onSortChange={setSort}
        pagination={{ page, pageSize: PAGE_SIZE, hasMore }}
        pageSizes={[]}
        onPaginationChange={(next) => setPage(next.page)}
        rowActions={canAct || canFeature ? [
          ...(canAct ? [{
            label: t('reviews.action_hide', { defaultValue: 'Ocultar' }),
            visible: (r: ReviewRow) => r.is_visible,
            onClick: (r: ReviewRow) => {
              if (actionLoading !== r.id) void handleToggleVisibility(r);
            },
          }, {
            label: t('reviews.action_show', { defaultValue: 'Mostrar' }),
            visible: (r: ReviewRow) => !r.is_visible,
            onClick: (r: ReviewRow) => {
              if (actionLoading !== r.id) void handleToggleVisibility(r);
            },
          }] : []),
          ...(canFeature ? [{
            label: t('reviews.action_feature', { defaultValue: 'Destacar' }),
            visible: (r: ReviewRow) => !r.is_featured,
            onClick: (r: ReviewRow) => {
              if (actionLoading !== r.id) void handleToggleFeatured(r);
            },
          }, {
            label: t('reviews.action_unfeature', { defaultValue: 'Quitar de destacadas' }),
            visible: (r: ReviewRow) => !!r.is_featured,
            onClick: (r: ReviewRow) => {
              if (actionLoading !== r.id) void handleToggleFeatured(r);
            },
          }] : []),
        ] : undefined}
      />
    </div>
  );
}
