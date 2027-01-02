import { useEffect, useState } from 'react';
import { rideService, type SignupPromotion } from '@tricigo/api';
import { signupPromoPrefill } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

/**
 * Loads the promotion of the code the user registered with (00665) when the
 * booking sheet opens, and puts its code in an empty promo field, or in place of
 * the code the home filled in by itself (TG-84). The server applies it to the
 * ride anyway; this only shows the discount before "Pedir". A code the user
 * typed or opened from a link is never replaced, and a field the user emptied stays empty for
 * that booking: coming back from the map opens the sheet again, and it is not another booking.
 *
 * Each opening asks again, and `signupPromoKnown` says whether it has its answer.
 * A read that failed is not an answer: the home's promotion waits, because a ride
 * booked with a code goes without the sign-up promotion. The next opening reads again.
 */
export function useSignupPromotion(): void {
  const userId = useAuthStore((s) => s.user?.id);
  useEffect(() => {
    useRideStore.setState({ signupPromoKnown: false });
    if (!userId) return;
    let cancelled = false;
    void rideService.readMySignupPromotion().then((promo: SignupPromotion | null) => {
      if (cancelled) return;
      const store = useRideStore.getState();
      const { promoCode, promoEntry } = store;
      const filledByHome = promoEntry.origin === 'home';
      const emptied = promoEntry.origin === 'typed' && !promoCode.trim();
      const code = emptied ? null : signupPromoPrefill(filledByHome ? '' : promoCode, promo?.code ?? null);
      if (code && filledByHome && code.trim().toUpperCase() === promoCode.trim().toUpperCase()) {
        // The same code: it becomes the sign-up's, and whatever the sheet learned about it stays
        // (a check that failed still waits for a tap).
        useRideStore.setState((s) => (s.promoEntry.origin === 'home' ? { promoEntry: { ...s.promoEntry, origin: 'signup' } } : s));
      } else if (code) store.choosePromoCode(code, 'signup');
      store.setSignupPromo(promo, true);
    }, () => {
      if (!cancelled) useRideStore.getState().setSignupPromo(null, false);
    });
    return () => { cancelled = true; };
  }, [userId]);
}

/**
 * Whether the account has that promotion, for a screen that only says so next to a price. It writes nothing:
 * the booking that may be half made behind it keeps its code and its own answer.
 */
export function useHasSignupPromotion(): boolean {
  const userId = useAuthStore((s) => s.user?.id);
  const [has, setHas] = useState(false);
  useEffect(() => {
    setHas(false);
    if (!userId) return;
    let current = true;
    void rideService.getMySignupPromotion().then((promo) => { if (current) setHas(promo !== null); });
    return () => { current = false; };
  }, [userId]);
  return has;
}
