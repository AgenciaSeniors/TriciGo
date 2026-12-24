import { useCallback, useEffect, useRef, useState } from 'react';
import type { IncidentReport } from '@tricigo/types';
import { incidentService } from '../services/incident.service';

type HistoryResult =
  | { owner: string; status: 'loaded'; rows: IncidentReport[] }
  | { owner: string; status: 'failed'; error: unknown };

/**
 * Only a successful read for this user can establish that there are no reports.
 *
 * The screen calls `refresh` when it gets the focus (`useRefreshOnFocus`): the first call is the
 * screen opening, and the others are the person coming back. What it shows stays until a newer
 * read succeeds: a refresh never brings back the loading state, and a failed one changes nothing.
 * Coming back during the first read, or a retry, reads once more when that one ends.
 */
export function useIncidentHistory(userId: string | undefined) {
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Reads are numbered as they start. An answer to number `settled` or lower is too old to show.
  const started = useRef(0);
  const settled = useRef(0);
  // The first read, or a retry, has not answered yet.
  const waiting = useRef(false);
  const opened = useRef(false);
  const cameBack = useRef(false);

  const read = useCallback(() => {
    if (!userId) return;
    started.current += 1;
    const number = started.current;
    /** Whether the person came back while the screen waited for this read. */
    const missedReturn = () => {
      const missed = cameBack.current;
      cameBack.current = false;
      return missed;
    };
    void incidentService.getMyIncidents(userId).then(
      (rows) => {
        if (number <= settled.current) return;
        settled.current = number;
        waiting.current = false;
        setResult({ owner: userId, status: 'loaded', rows });
        if (missedReturn()) read();
      },
      (error: unknown) => {
        if (number <= settled.current) return;
        // Still the first answer the screen waits for: the failure is older than the return.
        if (missedReturn()) { read(); return; }
        waiting.current = false;
        setResult((shown) => (shown?.owner === userId ? shown : { owner: userId, status: 'failed', error }));
      },
    );
  }, [userId]);

  useEffect(() => {
    setResult(null);
    waiting.current = !!userId;
    read();
    return () => {
      // An answer to a read for this user, or from before a retry, is not shown from here on.
      settled.current = started.current;
      waiting.current = false;
      cameBack.current = false;
    };
  }, [read, userId, attempt]);

  const refresh = useCallback(() => {
    const opening = !opened.current;
    opened.current = true;
    if (!waiting.current) read();
    else if (!opening) cameBack.current = true;
  }, [read]);

  // Hide the previous owner's data even before the effect cleans up.
  if (!userId) return { status: 'idle', refresh } as const;
  if (result?.owner !== userId) return { status: 'loading', refresh } as const;
  if (result.status === 'loaded') return { ...result, refresh };

  const retry = () => {
    setResult(null);
    // Two presses on the same button request the same attempt.
    setAttempt(attempt + 1);
  };
  return { ...result, refresh, retry };
}
