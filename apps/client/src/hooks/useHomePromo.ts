import NetInfo from '@react-native-community/netinfo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { promotionService, rideService, type ActivePromotion } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { promoResultOf, useRideStore, type FirstBookingProof } from '@/stores/ride.store';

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
  // `failed`: the last read did not return a list, so it proves nothing.
  const [history, setHistory] = useState<{ userId: string; lastRide: Ride | null; failed?: boolean } | null>(null);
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
    setHistory((known) => (known?.lastRide && known.userId === userId ? known : null));
    if (!userId) return;
    // Reuse the return card's history read. Only a successful empty result
    // qualifies for the prefill. Keep that result when leaving home to book.
    void rideService.getRideHistoryFiltered({
      userId,
      page: 0,
      pageSize: 1,
      status: ['completed'],
      // An answer with no list (null, an empty body) is not "no rides".
      requireList: true,
    }).then((rides) => {
      if (reads.current.history === historyRead && currentUserId.current === userId) setHistory({ userId, lastRide: rides[0] ?? null });
    }).catch((error) => {
      logger.warn('Failed to load last ride', { error: String(error) });
      if (reads.current.history === historyRead && currentUserId.current === userId) {
        setHistory((known) => (known?.lastRide && known.userId === userId ? known : { userId, lastRide: null, failed: true }));
      }
    });
  }, [userId]);

  // The focus runs it at mount too, and again when the account or the home changes: one read each time.
  useFocusEffect(useCallback(() => { if (onHome) readHome(); }, [onHome, readHome]));
  useEffect(() => {
    if (!onHome) return;
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') readHome(); });
    // Back with a connection: what could not be read while there was none.
    let offline = false;
    const stopListening = NetInfo.addEventListener((state) => {
      const online = state.isConnected !== false && state.isInternetReachable !== false;
      if (online && offline) readHome();
      offline = !online;
    });
    return () => { sub.remove(); stopListening(); };
  }, [onHome, readHome]);

  const own = history && history.userId === userId ? history : null;
  const lastRide = own && !own.failed ? own.lastRide : undefined;
  const proof: FirstBookingProof = !userId || !own ? 'pending' : own.lastRide ? 'completed' : own.failed ? 'failed' : 'empty';
  // The booking reads the proof from the store: it stays while the rider is off the home.
  useEffect(() => {
    useRideStore.getState().setHomeHistory(userId ?? null, proof);
  }, [userId, proof]);
  const firstCode: unknown = promos.list[0]?.code;
  return {
    activePromos: promos.list,
    lastRide,
    homePromoCode: lastRide === null && promos.latest && typeof firstCode === 'string' ? firstCode.trim() || null : null,
  };
}

export function useHomePromo({
  code,
  readyToPrefill,
  eligible,
  paused = false,
  fareCup,
  validatingPromo,
  validatePromo,
}: {
  code: string | null;
  readyToPrefill: boolean;
  eligible: boolean;
  /** A company pays this booking: keep the code, without filling in or checking it. */
  paused?: boolean;
  fareCup: number;
  validatingPromo: boolean;
  validatePromo: (opts?: { auto?: boolean }) => Promise<void>;
}) {
  const fromHome = useRideStore((s) => s.promoEntry.origin === 'home' && !!s.promoCode.trim());
  const autoCheck = useRideStore((s) => s.promoEntry.autoCheck);
  const hasResult = useRideStore((s) => promoResultOf(s) !== null);
  // The sign-up promotion goes first, and only a proved first booking counts:
  // nothing is filled in or checked until both are known.
  const signupKnown = useRideStore((s) => s.signupPromoKnown);
  const proof = useRideStore((s) => s.homeHistory.proof);

  useEffect(() => {
    if (paused) return;
    if (code && eligible && readyToPrefill && signupKnown && proof === 'empty') useRideStore.getState().prefillHomePromo(code);
  }, [code, eligible, paused, readyToPrefill, signupKnown, proof]);

  useEffect(() => {
    if (!fromHome || paused) return;
    // A completed ride, or a ride the home's code does not apply to, takes it out.
    if (proof === 'completed' || !eligible) {
      useRideStore.getState().removeHomePromo();
    } else if (signupKnown && proof === 'empty' && autoCheck && fareCup > 0 && !validatingPromo && !hasResult) {
      void validatePromo({ auto: true });
    }
  }, [fromHome, eligible, paused, signupKnown, proof, autoCheck, fareCup, validatingPromo, hasResult, validatePromo]);
}
