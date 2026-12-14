import { useEffect, useState } from 'react';
import { promotionService, rideService, type ActivePromotion } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';

export function useHomeBookingData(userId: string | undefined, onHome: boolean) {
  const [activePromos, setActivePromos] = useState<ActivePromotion[]>([]);
  const [history, setHistory] = useState<{ userId: string; lastRide: Ride | null } | null>(null);

  useEffect(() => {
    if (!onHome) return;
    let cancelled = false;
    setActivePromos([]);
    void promotionService.getActivePromotions(6).then((promos) => {
      if (!cancelled) setActivePromos(promos);
    }).catch((error) => logger.warn('Failed to load promotions feed', { error: String(error) }));
    return () => { cancelled = true; };
  }, [onHome]);

  useEffect(() => {
    if (!onHome) return;
    setHistory(null);
    if (!userId) return;
    let cancelled = false;
    // Reuse the return card's history read. Only a successful empty result
    // qualifies for the prefill. Keep that result when leaving home to book.
    void rideService.getRideHistoryFiltered({
      userId,
      page: 0,
      pageSize: 1,
      status: ['completed'],
    }).then((rides) => {
      if (!cancelled) setHistory({ userId, lastRide: rides[0] ?? null });
    }).catch((error) => logger.warn('Failed to load last ride', { error: String(error) }));
    return () => { cancelled = true; };
  }, [userId, onHome]);

  const lastRide = history && history.userId === userId ? history.lastRide : undefined;
  return {
    activePromos,
    lastRide,
    homePromoCode: lastRide === null ? activePromos[0]?.code?.trim() || null : null,
  };
}

export function useHomePromo({
  code,
  readyToPrefill,
  eligible,
  fareCup,
  validatingPromo,
  validatePromo,
}: {
  code: string | null;
  readyToPrefill: boolean;
  eligible: boolean;
  fareCup: number;
  validatingPromo: boolean;
  validatePromo: (opts?: { auto?: boolean }) => Promise<void>;
}) {
  const prefill = useRideStore((s) => s.homePromoPrefill);
  const hasResult = useRideStore((s) => s.promoResult !== null);

  useEffect(() => {
    if (code && eligible && readyToPrefill) useRideStore.getState().prefillHomePromo(code);
  }, [code, eligible, readyToPrefill]);

  useEffect(() => {
    if (!prefill || prefill === 'dismissed') return;
    const store = useRideStore.getState();
    if (store.homePromoPrefill !== prefill || store.promoCode !== prefill.code) return;
    if (!eligible) {
      store.setPromoCode('');
    } else if (fareCup > 0 && !validatingPromo && !hasResult) {
      void validatePromo({ auto: true });
    }
  }, [prefill, eligible, fareCup, validatingPromo, hasResult, validatePromo]);
}
