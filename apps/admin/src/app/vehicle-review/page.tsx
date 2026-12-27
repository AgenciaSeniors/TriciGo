'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CarFront, RefreshCw } from 'lucide-react';
import { useTranslation } from '@tricigo/i18n';
import { vehicleReviewService, type VehicleReviewCard as VehicleCard } from '@tricigo/api';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { useToast } from '@/components/ui/AdminToast';
import { VehicleReviewCard, useVehicleDocumentUrls } from '@/components/vehicles/VehicleReviewCard';
import { usePanelCan } from '@/lib/usePanelCan';
import { opsErrorMessage } from '@/lib/opsErrors';

// Vehicles to review (00745): the ones approved or suspended drivers added or changed, and approved
// ones whose plate is not confirmed yet, oldest first. A driver still in review has his vehicle
// approved with his profile, from his page. Data: ops_vehicles; decisions: ops_review_vehicle,
// bound to the card the reviewer saw (supabase/migrations/00745_multi_vehicle_drivers.sql).

export default function VehicleReviewPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const { can } = usePanelCan();
  const canReview = can('drivers.review');

  const [cards, setCards] = useState<VehicleCard[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const request = useRef(0);

  /**
   * `silent` keeps the cards on screen when the reload fails (after a decision, or "Recargar" with
   * cards shown): a warning instead of the error state.
   */
  const load = useCallback(
    async (silent = false) => {
      const id = ++request.current;
      setLoading(true);
      try {
        const list = await vehicleReviewService.getQueue();
        if (id !== request.current) return;
        setCards(list);
        setError(null);
      } catch (err) {
        if (id !== request.current) return;
        if (silent) {
          showToast('warning', t('vehicle_review.reload_failed'));
        } else {
          setCards(null);
          setError(err);
        }
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [showToast, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const reloadSilently = useCallback(() => load(true), [load]);
  const urls = useVehicleDocumentUrls(cards);

  const counts = useMemo(
    () => ({
      pending: (cards ?? []).filter((c) => c.review_status === 'pending').length,
      plates: (cards ?? []).filter((c) => c.plate_to_confirm).length,
      sport: (cards ?? []).filter((c) => c.sport_status === 'pending' && c.review_status === 'approved').length,
    }),
    [cards],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle">
            {t('vehicle_review.page_eyebrow')}
          </p>
          <h1 className="font-display text-page font-semibold tracking-[-0.02em] text-ink md:text-page-lg">
            {t('vehicle_review.title')}
          </h1>
          <p className="mt-0.5 max-w-[80ch] text-[12.5px] text-ink-muted">{t('vehicle_review.description')}</p>
        </div>
        <button
          type="button"
          onClick={() => void load(cards !== null)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-wait disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {t('vehicle_review.reload')}
        </button>
      </div>

      {cards !== null && cards.length > 0 && (
        <div className="flex flex-wrap gap-2 text-[12px]">
          <span className="rounded-full bg-amber-500/10 px-2.5 py-1 font-medium text-amber-800 dark:text-amber-400">
            {t('vehicle_review.summary_pending', { n: counts.pending })}
          </span>
          {counts.sport > 0 && (
            <span className="rounded-full bg-amber-500/10 px-2.5 py-1 font-medium text-amber-800 dark:text-amber-400">
              {t('vehicle_review.summary_sport', { count: counts.sport })}
            </span>
          )}
          {counts.plates > 0 && (
            <span className="rounded-full bg-surface-sunken px-2.5 py-1 font-medium text-ink-muted">
              {t('vehicle_review.summary_plates', { n: counts.plates })}
            </span>
          )}
        </div>
      )}

      {cards === null && loading && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" aria-busy="true" aria-label={t('vehicle_review.loading')}>
          {[0, 1].map((i) => (
            <div key={i} className="h-72 animate-pulse rounded-xl border border-line bg-surface-sunken/60" />
          ))}
        </div>
      )}

      {cards === null && !loading && error !== null && (
        <div className="rounded-xl border border-line bg-surface-elevated">
          <DataEmptyState
            icon={AlertTriangle}
            tone="warning"
            title={t('vehicle_review.error_title')}
            body={opsErrorMessage(error, t)}
            action={{ label: t('vehicle_review.retry'), onClick: () => void load() }}
          />
        </div>
      )}

      {cards !== null && cards.length === 0 && (
        <div className="rounded-xl border border-line bg-surface-elevated">
          <DataEmptyState
            icon={CarFront}
            tone="success"
            title={t('vehicle_review.empty_title')}
            body={t('vehicle_review.empty_body')}
          />
        </div>
      )}

      {cards !== null && cards.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          {cards.map((card) => (
            <VehicleReviewCard key={card.id} card={card} urls={urls} canReview={canReview} onChanged={reloadSilently} />
          ))}
        </div>
      )}
    </div>
  );
}
