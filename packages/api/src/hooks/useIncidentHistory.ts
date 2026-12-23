import { useEffect, useState } from 'react';
import type { IncidentReport } from '@tricigo/types';
import { incidentService } from '../services/incident.service';

type HistoryResult =
  | { owner: string; status: 'loaded'; rows: IncidentReport[] }
  | { owner: string; status: 'failed'; error: unknown };

/** Only a successful read for this user can establish that there are no reports. */
export function useIncidentHistory(userId: string | undefined) {
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setResult(null);
    if (!userId) return;

    let active = true;
    void incidentService.getMyIncidents(userId).then(
      (rows) => {
        if (active) setResult({ owner: userId, status: 'loaded', rows });
      },
      (error: unknown) => {
        if (active) setResult({ owner: userId, status: 'failed', error });
      },
    );
    return () => { active = false; };
  }, [userId, attempt]);

  // Hide the previous owner's data even before the effect cleans up.
  if (!userId) return { status: 'idle' } as const;
  if (result?.owner !== userId) return { status: 'loading' } as const;
  if (result.status === 'loaded') return result;

  const retry = () => {
    setResult(null);
    // Two presses on the same button request the same attempt.
    setAttempt(attempt + 1);
  };
  return { ...result, retry };
}
