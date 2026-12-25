'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { scheduledPriceService, type ScheduledPriceHistoryRow } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { formatAdminDate } from '@/lib/formatDate';

const STATUS_KEY: Record<ScheduledPriceHistoryRow['status'], string> = {
  lowered: 'rides.price_forecast_lowered',
  asked: 'rides.price_forecast_asked',
  accepted: 'rides.price_forecast_accepted',
  declined: 'rides.price_forecast_declined',
  withdrawn: 'rides.price_forecast_withdrawn',
};

/** How the forecast moved the price of a ride booked for later (00835): why it is not the booked one. */
export function ScheduledPriceHistory({ rideId }: { rideId: string }) {
  const { t } = useTranslation('admin');
  const [rows, setRows] = useState<ScheduledPriceHistoryRow[]>([]);

  useEffect(() => {
    let alive = true;
    scheduledPriceService.getHistory(rideId).then((r) => alive && setRows(r)).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [rideId]);

  if (rows.length === 0) return null;
  return (
    <section className="bg-surface-elevated rounded-xl shadow-sm border border-line p-6 mb-8">
      <h2 className="text-lg font-bold mb-4">{t('rides.price_forecast_section')}</h2>
      <ul className="divide-y divide-line text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="text-ink">
              {t(STATUS_KEY[r.status], { before: formatCUP(r.pays_before_cup), after: formatCUP(r.pays_after_cup) })}
            </span>
            <span className="ml-auto text-xs text-ink-subtle">{formatAdminDate(r.answered_at ?? r.created_at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
