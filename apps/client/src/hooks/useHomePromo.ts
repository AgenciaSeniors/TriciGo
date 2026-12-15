import { useEffect, useRef, useState } from 'react';
import { promotionService, rideService, type ActivePromotion } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';

export function useHomeBookingData(userId: string | undefined, onHome: boolean) {
  const [activePromos, setActivePromos] = useState<ActivePromotion[]>([]);
  const [history, setHistory] = useState<{ userId: string; lastRide: Ride | null } | null>(null);
  const currentUserId = useRef(userId);
  currentUserId.current = userId;
  const reads = useRef({ promos: 0, history: 0 });

  useEffect(() => {
    const versions = reads.current;
    setActivePromos([]);
    setHistory(null);
    // Leaving home keeps pending reads alive. Only an account change,
    // unmount, or a newer read can supersede them.
    return () => {
      versions.promos++;
      versions.history++;
    };
  }, [userId]);

  useEffect(() => {
    if (!onHome) return;
    const read = ++reads.current.promos;
    setActivePromos([]);
    void promotionService.getActivePromotions(6).then((promos) => {
      if (reads.current.promos === read && currentUserId.current === userId) setActivePromos(promos);
    }).catch((error) => logger.warn('Failed to load promotions feed', { error: String(error) }));
  }, [userId, onHome]);

  useEffect(() => {
    if (!onHome) return;
    setHistory(null);
    if (!userId) return;
    const read = ++reads.current.history;
    // Reuse the return card's history read. Only a successful empty result
    // qualifies for the prefill. Keep that result when leaving home to book.
    void rideService.getRideHistoryFiltered({
      userId,
      page: 0,
      pageSize: 1,
      status: ['completed'],
    }).then((rides) => {
      if (reads.current.history === read && currentUserId.current === userId) setHistory({ userId, lastRide: rides[0] ?? null });
    }).catch((error) => logger.warn('Failed to load last ride', { error: String(error) }));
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
    } else if (fareCup > 0 && !validatingPromo && !hasResult && !prefill.awaitingManualRetry) {
      void validatePromo({ auto: true });
    }
  }, [prefill, eligible, fareCup, validatingPromo, hasResult, validatePromo]);
}
