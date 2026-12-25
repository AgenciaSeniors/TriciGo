import { useCallback, useEffect, useRef, useState } from 'react';
import type { ShareOutcome } from './rideShare';

/** Two taps of one hand gesture were 87 to 162 ms apart (TG-18). */
export const SHARE_REPEAT_MS = 300;
/** How long "Enlace copiado" stays. */
const COPIED_MS = 3_000;

export const wasShared = (outcome: ShareOutcome | null): boolean => outcome === 'shared' || outcome === 'copied';

/**
 * One share per tap of the person, for every button that shares or copies.
 *
 * Disabling the button while the browser works is not enough: a clipboard answers in a few
 * milliseconds, before the second tap of a double tap, and the message went out twice. After a share
 * that went out, a repeat within SHARE_REPEAT_MS of its tap is ignored. A sheet the person closed, or
 * a browser that refused, frees the button at once.
 *
 * `scope` names what is shared (a link, a code). With another one, the button starts clean: an answer
 * that arrives late never changes what the new one says.
 */
export function useShareAction(scope: string): {
  busy: boolean;
  outcome: ShareOutcome | null;
  /** Null when the tap was a repeat. Must be called inside the tap: the browser asks for it. */
  share: (run: () => Promise<ShareOutcome>) => Promise<ShareOutcome | null>;
  /** Forget what the last share said. */
  clear: () => void;
} {
  const last = useRef<{ scope: string; startedAt: number; busy: boolean; shared: boolean } | null>(null);
  const [shown, setShown] = useState<{ scope: string; busy: boolean; outcome: ShareOutcome | null } | null>(null);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const share = useCallback(async (run: () => Promise<ShareOutcome>) => {
    const startedAt = performance.now();
    const held = last.current;
    if (held?.scope === scope && (held.busy || (held.shared && startedAt - held.startedAt < SHARE_REPEAT_MS))) return null;
    const mine = { scope, startedAt, busy: true, shared: false };
    last.current = mine;
    setShown({ scope, busy: true, outcome: null });
    let outcome: ShareOutcome;
    try {
      outcome = await run();
    } catch {
      outcome = 'failed';
    }
    mine.busy = false;
    mine.shared = wasShared(outcome);
    if (mounted.current && last.current === mine) setShown({ scope, busy: false, outcome });
    return outcome;
  }, [scope]);

  const clear = useCallback(() => setShown(null), []);

  useEffect(() => {
    if (shown?.outcome !== 'copied') return;
    const id = setTimeout(() => setShown((now) => (now === shown ? null : now)), COPIED_MS);
    return () => clearTimeout(id);
  }, [shown]);

  const mine = shown?.scope === scope ? shown : null;
  return { busy: mine?.busy ?? false, outcome: mine?.outcome ?? null, share, clear };
}
