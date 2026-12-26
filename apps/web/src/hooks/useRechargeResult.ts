'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { paymentService, type RechargeCheck, type RechargeResult } from '@tricigo/api';
import { stillSignedIn } from '@/lib/useSession';

/** Every 3 s for two minutes: NETOPIA's notice usually takes seconds. */
const FAST_MS = 3000;
const FAST_READS = 40;
/** Then every 15 s for 18 more. */
const SLOW_MS = 15_000;
const MAX_READS = FAST_READS + 72;

/** The results after which another payment cannot be a second charge for the same recharge. */
const SETTLED: readonly RechargeResult[] = ['credited', 'refunded', 'canceled', 'declined', 'closed'];

export interface RechargeStatus {
  result: RechargeResult;
  /**
   * The payment can still be charged: no page offers to pay again (TG-133). It ends when the
   * server has a result, which after a decline needs NETOPIA to say that the payment ended.
   */
  pending: boolean;
  /** NETOPIA says that no card was processed, and the server accepts that to pay again. */
  unprocessed: boolean;
  /** Ask NETOPIA now. Only on the person's tap: it may close the payment. */
  check: () => Promise<RechargeCheck>;
  /** The server says that the payment is not of `ownerId`: forget it. */
  foreign: boolean;
  /**
   * With an `ownerId`: whether the server said that the payment is of that account. Until 'yes' it
   * may be somebody else's: /wallet and /profile/corporate say nothing of it, not even that it is in
   * process, and show no reference, but they do not offer to pay again either. 'unread': it could not be asked.
   */
  owned: 'yes' | 'asking' | 'unread';
  /** Ask now whose it is, without waiting for the next read. Over when that read is. */
  askOwner: () => Promise<void>;
}

/**
 * Whose payment it is: null when `ownerId` has none with that id, undefined when it could not be read.
 * The database shows a payment only to its account. Asked without its session (another account, or one
 * that could not be renewed), it answers "none" too, and that is no reason to forget the payment.
 */
async function ownerOf(intentId: string, ownerId: string): Promise<string | null | undefined> {
  try {
    await stillSignedIn(ownerId);
    const owner = (await paymentService.getPaymentIntent(intentId))?.user_id;
    if (!owner) await stillSignedIn(ownerId);
    return owner ?? null;
  } catch (err) {
    // 22P02: the address does not have the id of any payment, and asking again will not change it.
    return (err as { code?: string } | null)?.code === '22P02' ? null : undefined;
  }
}

/**
 * The real result of the recharge in ?intent=, for the pages a card payment
 * comes back to (TG-133). It starts as 'processing' and only the server's
 * answer changes it: a read that fails leaves what was last known, so a page
 * never says "credited" on its own.
 *
 * It stops on 'credited' and 'refunded', never on a decline: NETOPIA can send a
 * declined notice and the paid one later. After 20 minutes it asks again each
 * time the tab comes back to the front, and a check() that does not end it
 * starts the reads over.
 *
 * `ownerId`: the account of a page that speaks of "your balance" (/wallet).
 * Anyone with the id can read the result (00736), so nothing is said until the
 * server confirms that the payment is of that account (TG-454).
 */
export function useRechargeResult(intentId: string, ownerId?: string): RechargeStatus {
  const [result, setResult] = useState<RechargeResult>('processing');
  const [notStarted, setNotStarted] = useState(false);
  const [foreign, setForeign] = useState(false);
  const owned = useRef(false);
  /** What is known of the owner, and for which payment and account: the one before never answers for the next. */
  const question = `${ownerId ?? ''} ${intentId}`;
  const [known, setKnown] = useState<{ question: string; owned: RechargeStatus['owned'] }>({ question: '', owned: 'asking' });
  // A read that left before check() answered must not bring the older result back.
  const generation = useRef(0);
  const latestIntent = useRef(intentId);
  latestIntent.current = intentId;
  // Starts the reads again; set by the effect of the intent on screen.
  const resume = useRef<() => void>(() => {});
  const readNow = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    setResult('processing');
    setNotStarted(false);
    setForeign(false);
    owned.current = !ownerId;
    if (!intentId) return;
    let stopped = false;
    let reading: Promise<void> | null = null;
    let reads = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const readOnce = async () => {
      clearTimeout(timer);
      reads += 1;
      const mine = generation.current;
      if (!owned.current && ownerId) {
        const owner = await ownerOf(intentId, ownerId);
        if (stopped) return;
        if (owner !== undefined && owner !== ownerId) {
          stopped = true;
          setForeign(true);
          return;
        }
        owned.current = owner !== undefined;
        setKnown({ question, owned: owned.current ? 'yes' : 'unread' });
      }
      const next = owned.current ? await paymentService.getRechargeResult(intentId) : null;
      if (stopped) return;
      const current = mine === generation.current;
      if (next && current) setResult(next);
      if (current && (next === 'credited' || next === 'refunded')) stopped = true;
      else if (reads < MAX_READS) timer = setTimeout(read, reads < FAST_READS ? FAST_MS : SLOW_MS);
    };
    /** One at a time: whoever asks meanwhile waits for the one on its way. */
    const read = (): Promise<void> => {
      if (stopped) return Promise.resolve();
      reading ??= readOnce().finally(() => { reading = null; });
      return reading;
    };
    const onVisible = () => {
      if (!document.hidden) void read();
    };

    // After check(): the webhook may still be crediting a paid payment, and the reads may have
    // run out, so they start over.
    resume.current = () => {
      if (stopped) return;
      reads = 0;
      clearTimeout(timer);
      timer = setTimeout(read, FAST_MS);
    };

    // The person is here: the reads that ran out start over.
    readNow.current = () => {
      reads = 0;
      return read();
    };
    void read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      resume.current = () => {};
      readNow.current = async () => {};
      generation.current += 1;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intentId, ownerId, question]);

  const askOwner = useCallback(() => readNow.current(), []);
  const check = useCallback(async () => {
    // It may close the payment: not before knowing that it is of this account. The reads find out.
    if (!owned.current) {
      resume.current();
      return 'unavailable';
    }
    const before = intentId;
    const answer = await paymentService.checkRecharge(before);
    if (before !== latestIntent.current) return 'unavailable';
    if (answer === 'not_started') setNotStarted(true);
    else if (answer !== 'unavailable' && answer !== 'unknown') {
      generation.current += 1;
      setNotStarted(false);
      setResult(answer);
    }
    if (answer !== 'credited' && answer !== 'refunded') resume.current();
    return answer;
  }, [intentId]);

  const unprocessed = notStarted && (result === 'processing' || result === 'unconfirmed');
  const ownership = !ownerId ? 'yes' : known.question === question ? known.owned : 'asking';
  return { result, pending: !!intentId && !SETTLED.includes(result) && !unprocessed, unprocessed, check, foreign, owned: ownership, askOwner };
}
