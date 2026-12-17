'use client';

import { useEffect, useState } from 'react';

/** Identity includes role, subject, account and page. No previous identity is ever rendered. */
export function useRecordSection<T>(identity: string, read: () => Promise<T>, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ identity: string; attempt: number; data?: T; unavailable: boolean } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void Promise.resolve().then(read).then(
      data => { if (current) setState({ identity, attempt, data, unavailable: false }); },
      () => { if (current) setState({ identity, attempt, unavailable: true }); },
    );
    return () => { current = false; };
  }, [identity, attempt, enabled, read]);
  const current = state?.identity === identity && state.attempt === attempt ? state : null;
  return {
    data: enabled ? current?.data : undefined,
    loading: enabled && !current,
    unavailable: !enabled || !!current?.unavailable,
    retry: () => setAttempt(value => value + 1),
  };
}
