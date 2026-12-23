import { useCallback, useEffect, useRef, useState } from 'react';
import type { IncidentReport } from '@tricigo/types';
import { incidentService } from '../services/incident.service';

type HistoryResult =
  | { owner: string; status: 'loaded'; rows: IncidentReport[] }
  | { owner: string; status: 'failed'; error: unknown };

/**
 * Only a successful read for this user can establish that there are no reports.
 *
 * The screen calls `refresh` when the person comes back to it. What it shows stays until a
 * newer read succeeds: a refresh never brings back the loading state, and a failed one
 * changes nothing.
 */
export function useIncidentHistory(userId: string | undefined) {
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Reads are numbered as they start. An answer to number `settled` or lower is too old to show.
  const started = useRef(0);
  const settled = useRef(0);

  const read = useCallback(() => {
    if (!userId) return;
    started.current += 1;
    const number = started.current;
    void incidentService.getMyIncidents(userId).then(
      (rows) => {
        if (number <= settled.current) return;
        settled.current = number;
        setResult({ owner: userId, status: 'loaded', rows });
      },
      (error: unknown) => {
        if (number <= settled.current) return;
        setResult((shown) => (shown?.owner === userId ? shown : { owner: userId, status: 'failed', error }));
      },
    );
  }, [userId]);

  useEffect(() => {
    setResult(null);
    read();
    // An answer to a read for this user, or from before a retry, is not shown from here on.
    return () => { settled.current = started.current; };
  }, [read, attempt]);

  // The first read, or a retry, is already on its way until it answers.
  const answered = result !== null && result.owner === userId;
  const refresh = useCallback(() => { if (answered) read(); }, [answered, read]);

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
