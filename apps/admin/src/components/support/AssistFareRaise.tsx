'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { fareRaiseService, type RideFareRaises } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { formatAdminDate } from '@/lib/formatDate';

interface Props {
  rideId: string;
  /** The ride's current fare (raise included). A raise changes it, which refetches the section. */
  fareCup: number;
  className: string;
}

/** "Sube tu oferta" (TG-34, 00708): whether and how much the rider raised. */
export function AssistFareRaise({ rideId, fareCup, className }: Props) {
  const { t } = useTranslation('admin');
  const [data, setData] = useState<RideFareRaises | null>(null);

  useEffect(() => {
    let alive = true;
    fareRaiseService.getRaises(rideId).then((d) => alive && setData(d)).catch(() => alive && setData(null));
    return () => { alive = false; };
  }, [rideId, fareCup]);

  if (!data) return null;
  return (
    <section className={className}>
      <h2 className="mb-3 text-lg font-bold">{t('ride_assist.fare_raise_card')}</h2>
      {data.raises.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('ride_assist.fare_raise_none')}</p>
      ) : (
        <>
          {/* A vehicle type change resets the raise; the history stays. */}
          <p className="mb-2 text-sm font-semibold text-ink">
            {data.fare_raise_pct === 0
              ? t('ride_assist.fare_raise_reset')
              : t('ride_assist.fare_raise_total', { pct: data.fare_raise_pct, price: formatCUP(fareCup) })}
          </p>
          <ul className="divide-y divide-line text-sm">
            {data.raises.map((r) => (
              <li key={r.created_at} className="flex flex-wrap items-center gap-2 py-2">
                <span className="text-ink">
                  {t('ride_assist.fare_raise_row', {
                    step: r.step_pct,
                    before: formatCUP(r.fare_before_cup),
                    after: formatCUP(r.fare_after_cup),
                    offers: r.offers_notified,
                  })}
                </span>
                <span className="ml-auto text-xs text-ink-subtle">{formatAdminDate(r.created_at)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
