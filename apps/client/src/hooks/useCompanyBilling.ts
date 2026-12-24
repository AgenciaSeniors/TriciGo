import { useCallback, useRef, useState } from 'react';
import { corporateService, walletService } from '@tricigo/api';
import type { CorporateBillingSummary, CorporateRide } from '@tricigo/types';
import { getErrorMessage, logger } from '@tricigo/utils';

/**
 * A part of the section: undefined while it was never read. `value` is null when its read failed and
 * nothing is known. `lastKnown`: the newest read failed, and this is what an earlier one brought.
 */
type Part<T> = { value: T | null; lastKnown: boolean } | undefined;
type Value<P extends PartName> = NonNullable<NonNullable<CompanyBilling[P]>['value']>;

export interface CompanyBilling {
  /** The month and the recent rides, read together. */
  month: Part<{ summary: CorporateBillingSummary; rides: CorporateRide[] }>;
  /** The company's available balance, in TriciCoin. */
  balance: Part<number>;
}
type PartName = keyof CompanyBilling;

const UNREAD: CompanyBilling = { month: undefined, balance: undefined };

const READ: { [P in PartName]: (accountId: string) => Promise<Value<P>> } = {
  month: async (accountId) => {
    const [summary, rides] = await Promise.all([
      corporateService.getBillingSummary(accountId),
      corporateService.getCorporateRides(accountId, 0, 10),
    ]);
    return { summary, rides };
  },
  balance: async (accountId) => (await walletService.getCorporateBalance(accountId)).available,
};

/**
 * What "Facturación" shows, for each company of the account (TG-459). A read that
 * fails is null, never a 0. Answers are kept under their own company, and one never
 * replaces the answer of a read that started later: opening the section again,
 * "Reintentar" and a credited payment all read while another read may be on its way.
 * When the newest read failed, what is still on screen is said to be the last one known.
 */
export function useCompanyBilling() {
  const [billing, setBilling] = useState<Record<string, CompanyBilling>>({});
  // Reads per company and part: how many started, the newest one that decided what is shown and the newest one that failed.
  const reads = useRef<Record<string, { started: number; shown: number; failed: number }>>({});

  const readPart = useCallback(async <P extends PartName>(accountId: string, part: P, outdated: boolean) => {
    const count = (reads.current[`${accountId}:${part}`] ??= { started: 0, shown: 0, failed: 0 });
    const mine = ++count.started;
    const value = await READ[part](accountId).catch((err: unknown) => {
      logger.warn('company_billing_read_failed', { accountId, part, error: getErrorMessage(err) });
      return null;
    });
    if (value === null) count.failed = Math.max(count.failed, mine);
    if (mine < count.shown) return;
    const show = (next: (now: CompanyBilling[P]) => CompanyBilling[P]) => setBilling((prev) => {
      const now = prev[accountId] ?? UNREAD;
      return { ...prev, [accountId]: { ...now, [part]: next(now[part]) } };
    });
    if (value !== null || outdated) {
      count.shown = mine;
      show(() => ({ value, lastKnown: value !== null && mine < count.failed }) as CompanyBilling[P]);
    } else if (mine === count.started) {
      // A failure never takes away what was read before, but it says so.
      show((now) => ({ value: now?.value ?? null, lastKnown: !!now && now.value !== null }) as CompanyBilling[P]);
    }
  }, []);

  /** `credited`: a payment just came in, so the balance on screen is old and a failed read takes it away. */
  const read = useCallback(async (accountId: string, { credited = false } = {}) => {
    await Promise.all([readPart(accountId, 'month', false), readPart(accountId, 'balance', credited)]);
  }, [readPart]);

  return { billingOf: (accountId: string): CompanyBilling => billing[accountId] ?? UNREAD, readBilling: read };
}
