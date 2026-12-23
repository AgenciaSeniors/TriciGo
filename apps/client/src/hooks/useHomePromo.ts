import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { promotionService, rideService, type ActivePromotion } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { promoResultOf, useRideStore } from '@/stores/ride.store';

/**
 * The promotions and the last completed ride of the idle home, and the code its
 * first promotion puts in a rider's first booking (TG-84).
 *
 * The home stays mounted in the background and under another tab, so both are read
 * again when the rider comes back to it: a ride completed meanwhile, or on another
 * phone, makes the next booking not the first. The cards stay on screen during the
 * new read, but the code waits for it: only the latest answers prove a first booking.
 */
export function useHomeBookingData(userId: string | undefined, onHome: boolean) {
  const [promos, setPromos] = useState<{ list: ActivePromotion[]; latest: boolean }>({ list: [], latest: false });
  const [history, setHistory] = useState<{ userId: string; lastRide: Ride | null } | null>(null);
  const currentUserId = useRef(userId);
  currentUserId.current = userId;
  const reads = useRef({ promos: 0, history: 0 });

  useEffect(() => {
    const versions = reads.current;
    setPromos({ list: [], latest: false });
    setHistory(null);
    // Leaving home keeps pending reads alive. Only an account change,
    // unmount, or a newer read can supersede them.
    return () => {
      versions.promos++;
      versions.history++;
    };
  }, [userId]);

  const readHome = useCallback(() => {
    const promosRead = ++reads.current.promos;
    setPromos((shown) => ({ ...shown, latest: false }));
    void promotionService.getActivePromotions(6).then((list) => {
      if (reads.current.promos === promosRead && currentUserId.current === userId) setPromos({ list, latest: true });
    }).catch((error) => logger.warn('Failed to load promotions feed', { error: String(error) }));

    const historyRead = ++reads.current.history;
    // A completed ride stays one; "no rides yet" has to be proved again.
    setHistory((known) => (known?.lastRide ? known : null));
    if (!userId) return;
    // Reuse the return card's history read. Only a successful empty result
    // qualifies for the prefill. Keep that result when leaving home to book.
    void rideService.getRideHistoryFiltered({
      userId,
      page: 0,
      pageSize: 1,
      status: ['completed'],
    }).then((rides) => {
      if (reads.current.history === historyRead && currentUserId.current === userId) setHistory({ userId, lastRide: rides[0] ?? null });
    }).catch((error) => logger.warn('Failed to load last ride', { error: String(error) }));
  }, [userId]);

  // The focus runs it at mount too, and again when the account or the home changes: one read each time.
  useFocusEffect(useCallback(() => { if (onHome) readHome(); }, [onHome, readHome]));
  useEffect(() => {
    if (!onHome) return;
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') readHome(); });
    return () => sub.remove();
  }, [onHome, readHome]);

  const lastRide = history && history.userId === userId ? history.lastRide : undefined;
  return {
    activePromos: promos.list,
    lastRide,
    homePromoCode: lastRide === null && promos.latest ? promos.list[0]?.code?.trim() || null : null,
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
  const hasResult = useRideStore((s) => promoResultOf(s) !== null);
  // The sign-up promotion goes first: nothing is filled in or checked until it is known.
  const signupKnown = useRideStore((s) => s.signupPromoKnown);

  useEffect(() => {
    if (code && eligible && readyToPrefill && signupKnown) useRideStore.getState().prefillHomePromo(code);
  }, [code, eligible, readyToPrefill, signupKnown]);

  useEffect(() => {
    if (!prefill || prefill === 'dismissed') return;
    const store = useRideStore.getState();
    if (store.homePromoPrefill !== prefill || store.promoCode !== prefill.code) return;
    if (!eligible) {
      store.setPromoCode('');
    } else if (signupKnown && fareCup > 0 && !validatingPromo && !hasResult) {
      void validatePromo({ auto: true });
    }
  }, [prefill, eligible, signupKnown, fareCup, validatingPromo, hasResult, validatePromo]);
}
