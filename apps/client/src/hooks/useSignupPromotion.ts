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
 * typed or opened from a link is never replaced.
 *
 * True once the server answered whether there is one. A read that failed is not
 * an answer: the home's promotion stays out, because a ride booked with a code
 * goes without the sign-up promotion. The next opening of the sheet reads again.
 */
export function useSignupPromotion(): boolean {
  const userId = useAuthStore((s) => s.user?.id);
  const [answeredFor, setAnsweredFor] = useState<string | null>(null);
  useEffect(() => {
    setAnsweredFor(null);
    if (!userId) return;
    let cancelled = false;
    void rideService.readMySignupPromotion().then((promo: SignupPromotion | null) => {
      if (cancelled) return;
      const store = useRideStore.getState();
      store.setSignupPromo(promo);
      const { promoCode, homePromoPrefill } = store;
      const filledByHome = !!homePromoPrefill && homePromoPrefill !== 'dismissed' && homePromoPrefill.code === promoCode;
      const code = signupPromoPrefill(filledByHome ? '' : promoCode, promo?.code ?? null);
      if (code) store.setPromoCode(code);
      setAnsweredFor(userId);
    }, () => {
      if (!cancelled) useRideStore.getState().setSignupPromo(null);
    });
    return () => { cancelled = true; };
  }, [userId]);
  return answeredFor === userId;
}
