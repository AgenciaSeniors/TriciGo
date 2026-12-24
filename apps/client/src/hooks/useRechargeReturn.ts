import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseClient, paymentService, type RechargeResult } from '@tricigo/api';
import { useRefreshOnFocus } from './useRefreshOnFocus';

// The same pace as the web's useRechargeResult: every 3 s for two minutes, then every 15 s for 18 more.
const FAST_MS = 3000;
const FAST_READS = 40;
const SLOW_MS = 15_000;
const MAX_READS = FAST_READS + 72;

/** 'checking': no answer yet. 'unread': it could not be read whose payment it is. */
export type RechargeReturnStatus = 'checking' | 'unread' | RechargeResult;

export interface RechargeReturn {
  /** null: nothing to say. There is no payment, or it is of another account. */
  status: RechargeReturnStatus | null;
  /** The company that the payment is for, once the payment is read. */
  companyId: string | null;
}

/**
 * The payment, if it is of `ownerId`: null when it is not, undefined when it could not be read.
 * Anyone with the id can read its result (00736), so nothing is said before this (TG-454). Asked
 * without the session of `ownerId`, the database answers "none" too, and that is not "not yours".
 */
async function ownPayment(intentId: string, ownerId: string): Promise<{ companyId: string | null } | null | undefined> {
  try {
    const { data: { session } } = await getSupabaseClient().auth.getSession();
    if (session?.user.id !== ownerId) return undefined;
    const intent = await paymentService.getPaymentIntent(intentId);
    return intent?.user_id === ownerId ? { companyId: intent.corporate_account_id ?? null } : null;
  } catch (err) {
    // 22P02: the address does not have the id of any payment, and asking again will not change it.
    return (err as { code?: string } | null)?.code === '22P02' ? null : undefined;
  }
}

/**
 * The real result of the recharge in ?intent=, for the screen that a card payment comes back to.
 * Only the server's answer says a result: what could not be read leaves what was last known, or "in
 * process", and it stops on 'credited' and 'refunded', never on a decline, because NETOPIA can send
 * the paid notice after a declined one (TG-133). It only reads: the webhook credits the money.
 *
 * It is one check per payment and account. It starts when `ready` is true for the first time, and
 * nothing that is read again on focus starts it over. After 20 minutes it asks once each time the
 * person comes back.
 */
export function useRechargeReturn(intentId: string | undefined, ownerId: string | undefined, ready: boolean): RechargeReturn {
  const payment = intentId && ownerId ? `${ownerId} ${intentId}` : null;
  const started = useRef<string | null>(null);
  if (ready) started.current = payment;
  const asked = started.current === payment ? payment : null;
  /** What is known, and of which payment and account: the one before never answers for the next. */
  const [known, setKnown] = useState<RechargeReturn & { payment: string } | null>(null);
  const onComeBack = useRef<() => void>(() => {});

  useEffect(() => {
    if (!asked || !intentId || !ownerId) return;
    let over = false;
    let reads = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let own: { companyId: string | null } | undefined;
    let last: RechargeResult = 'processing';
    const say = (status: RechargeReturn['status']) => setKnown({ payment: asked, status, companyId: own?.companyId ?? null });

    const read = async () => {
      reads += 1;
      if (!own) {
        const found = await ownPayment(intentId, ownerId);
        if (over) return;
        if (found === null) {
          over = true;
          say(null);
          return;
        }
        own = found;
      }
      if (own) {
        const result = await paymentService.getRechargeResult(intentId);
        if (over) return;
        last = result ?? last;
        over = last === 'credited' || last === 'refunded';
      }
      say(own ? last : 'unread');
      if (over) return;
      if (reads < MAX_READS) timer = setTimeout(read, reads < FAST_READS ? FAST_MS : SLOW_MS);
      else onComeBack.current = () => { onComeBack.current = () => {}; void read(); };
    };
    void read();

    return () => {
      over = true;
      onComeBack.current = () => {};
      clearTimeout(timer);
    };
  }, [asked, intentId, ownerId]);

  useRefreshOnFocus(useCallback(() => onComeBack.current(), []));

  if (!asked) return { status: null, companyId: null };
  return known?.payment === asked ? known : { status: 'checking', companyId: null };
}
