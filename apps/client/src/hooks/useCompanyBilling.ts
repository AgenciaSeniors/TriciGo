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
  /** The month and the recent rides, read together. `of` is the month they were read for. */
  month: Part<{ of: string; summary: CorporateBillingSummary; rides: CorporateRide[] }>;
  /** The company's available balance, in TriciCoin. */
  balance: Part<number>;
}
type PartName = keyof CompanyBilling;

/** The month getBillingSummary reads, on this phone's clock. */
const monthNow = () => {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth()}`;
};
/** "Viajes este mes" of another month is not a figure of this one, not even as the last one known. */
const isOld = (part: PartName, value: unknown) => part === 'month' && (value as { of: string }).of !== monthNow();

const UNREAD: CompanyBilling = { month: undefined, balance: undefined };

const READ: { [P in PartName]: (accountId: string) => Promise<Value<P>> } = {
  month: async (accountId) => {
    const of = monthNow();
    const [summary, rides] = await Promise.all([
      corporateService.getBillingSummary(accountId),
      corporateService.getCorporateRides(accountId, 0, 10),
    ]);
    return { of, summary, rides };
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
  const countOf = (accountId: string, part: PartName) =>
    (reads.current[`${accountId}:${part}`] ??= { started: 0, shown: 0, failed: 0 });

  const readPart = useCallback(async <P extends PartName>(accountId: string, part: P) => {
    const count = countOf(accountId, part);
    const mine = ++count.started;
    let value = await READ[part](accountId).catch((err: unknown) => {
      logger.warn('company_billing_read_failed', { accountId, part, error: getErrorMessage(err) });
      return null;
    });
    if (value !== null && isOld(part, value)) value = null;
    if (value === null) count.failed = Math.max(count.failed, mine);
    if (mine <= count.shown) return;
    const show = (next: (now: CompanyBilling[P]) => CompanyBilling[P]) => setBilling((prev) => {
      const now = prev[accountId] ?? UNREAD;
      return { ...prev, [accountId]: { ...now, [part]: next(now[part]) } };
    });
    if (value !== null) {
      count.shown = mine;
      show(() => ({ value, lastKnown: mine < count.failed }) as CompanyBilling[P]);
    } else if (mine === count.started) {
      // A failure never takes away what was read before, but it says so.
      show((now) => {
        const kept = now && now.value !== null && !isOld(part, now.value) ? now.value : null;
        return { value: kept, lastKnown: kept !== null } as CompanyBilling[P];
      });
    }
  }, []);

  const read = useCallback(async (accountId: string) => {
    await Promise.all([readPart(accountId, 'month'), readPart(accountId, 'balance')]);
  }, [readPart]);

  /**
   * A payment to this company just came in. The companies of `sharing` pay from the same wallet: the
   * balances read before the payment go, also the ones still on their way, and are read again.
   */
  const readCredited = useCallback(async (accountId: string, sharing: string[]) => {
    const accountIds = [accountId, ...sharing.filter((id) => id !== accountId && reads.current[`${id}:balance`])];
    for (const id of accountIds) {
      const count = countOf(id, 'balance');
      count.shown = count.started;
    }
    setBilling((prev) => ({ ...prev, ...Object.fromEntries(accountIds.map((id) => [id, { ...(prev[id] ?? UNREAD), balance: undefined }])) }));
    await Promise.all(accountIds.map((id) => readPart(id, 'balance')));
  }, [readPart]);

  /** `monthEnded`: the figures read were of the month before, and this one has to be read. */
  const billingOf = (accountId: string): CompanyBilling & { monthEnded: boolean } => {
    const known = billing[accountId] ?? UNREAD;
    const monthEnded = !!known.month?.value && isOld('month', known.month.value);
    return { ...known, month: monthEnded ? undefined : known.month, monthEnded };
  };
  return { billingOf, readBilling: read, readCredited };
}
