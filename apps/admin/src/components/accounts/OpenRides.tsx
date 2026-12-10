'use client';

/**
 * The rides a person has open, in the dialogs that block or suspend them: neither action touches
 * them, and someone is waiting on the other side (TG-139).
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { accountOpsService, type OpenRide } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { rideAssistHref } from '@/lib/rideAssist';
import { getStatusLabel } from '@/lib/status-registry';

export type OpenRidesState = { state: 'loading' | 'error' } | { state: 'ready'; rides: OpenRide[] };

/** Read again each time the dialog opens. */
export function useOpenRides(userId: string | undefined, open: boolean): OpenRidesState {
  const [result, setResult] = useState<OpenRidesState>({ state: 'loading' });
  useEffect(() => {
    if (!open || !userId) return;
    let stale = false;
    setResult({ state: 'loading' });
    accountOpsService
      .getOpenRides(userId)
      .then((rides) => {
        if (!stale) setResult({ state: 'ready', rides });
      })
      .catch(() => {
        if (!stale) setResult({ state: 'error' });
      });
    return () => {
      stale = true;
    };
  }, [userId, open]);
  return result;
}

export function OpenRidesNotice({ result }: { result: OpenRidesState }) {
  const { t } = useTranslation('admin');
  if (result.state !== 'ready') {
    return (
      <p className="mb-4 text-sm text-ink-muted">
        {t(result.state === 'loading' ? 'open_rides.loading' : 'open_rides.error')}
      </p>
    );
  }
  if (result.rides.length === 0) return <p className="mb-4 text-sm text-ink-muted">{t('open_rides.none')}</p>;
  return (
    <div className="mb-4 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-400">
      <p className="font-semibold">{t('open_rides.title')}</p>
      <ul className="mt-1 space-y-2">
        {result.rides.map((r) => (
          <li key={r.id}>
            {t(r.role === 'rider' ? 'open_rides.as_rider' : 'open_rides.as_driver', {
              status: getStatusLabel('ride', r.status, t),
            })}
            {': '}
            {r.pickup_address} → {r.dropoff_address}{' '}
            <Link href={rideAssistHref(r.id)} className="font-semibold underline">
              {t('ride_assist.assist_open')}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
