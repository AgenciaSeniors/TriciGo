'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppError, paymentService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { CardCountryPayment } from '@tricigo/utils/cardCountry';

export interface CompanyRecharge {
  /** The company whose payment is being opened, or null. */
  sending: string | null;
  /** Opens the payment page. Throws when it could not. Does nothing while another one is on its way. */
  pay: (accountId: string, amountUsd: number, country: CardCountryPayment) => Promise<void>;
}

/** The browser was told to go and is still here: "Detener", or a page that never came. */
export const STILL_HERE_MS = 30_000;

/**
 * The recharges of /profile/corporate: one at a time, for all the companies of
 * the page. With one per company, two of them raced and the browser went to
 * the payment that answered last. Only the newest press counts: an answer that
 * arrives after leaving the page and coming back to it, or with another account
 * signed in, takes nobody anywhere and frees nothing.
 *
 * `payer` is the account that pays while it is the one signed in, or null.
 */
export function useCompanyRecharge(payer: string | null): CompanyRecharge {
  const { t } = useTranslation('web');
  const [sending, setSending] = useState<string | null>(null);
  const lock = useRef(false);
  /** Each press has its number. */
  const attempt = useRef(0);
  /** Who can pay now; null once the page is gone too. */
  const live = useRef<string | null>(null);
  useEffect(() => {
    live.current = payer;
    return () => { live.current = null; };
  }, [payer]);

  /** Whatever was on its way no longer counts, and another payment can start. */
  const free = useCallback(() => {
    attempt.current++;
    lock.current = false;
    setSending(null);
  }, []);
  // "Back" from the payment page brings this one as it was left, still waiting.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) free(); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [free]);

  // The web's way of paying (as in /wallet): the intent, the processor's page,
  // and back to ?intent=<id>, which the page reads.
  const pay = useCallback(async (accountId: string, amountUsd: number, country: CardCountryPayment) => {
    const userId = live.current;
    if (!userId || lock.current) return;
    lock.current = true;
    const mine = ++attempt.current;
    setSending(accountId);
    try {
      const { redirectUrl } = await paymentService.createRechargeIntent({
        provider: 'netopia',
        userId,
        amountUsd,
        ...country,
        corporateAccountId: accountId,
        returnUrl: `${window.location.origin}/profile/corporate`,
      });
      if (mine !== attempt.current) return;
      if (live.current !== userId) { free(); return; }
      if (!redirectUrl) throw new AppError(t('corporate_recharge_no_url'), 'NO_REDIRECT', 502);
      // Still locked: the browser is on its way out.
      window.location.href = redirectUrl;
      window.setTimeout(() => { if (mine === attempt.current) free(); }, STILL_HERE_MS);
    } catch (err) {
      if (mine !== attempt.current) return;
      free();
      throw err;
    }
  }, [free, t]);

  return { sending, pay };
}
