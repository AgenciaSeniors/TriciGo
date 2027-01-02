'use client';

// The parcel of a pilot business, on /rides/[id] while a driver has it (00873, TG-447). A driver who calls instead of
// telling the app leaves nothing in the list of undelivered parcels: here the team passes the parcel to support, and
// from there it is in that list as any other.

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { AppError, businessParcelService, type ShopParcel } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { DialogButton } from '@/components/ui/AdminDialog';
import { useRecordSection } from '@/hooks/useRecordSection';
import { usePanelCan } from '@/lib/usePanelCan';
import { ParcelDialog } from './ParcelDialog';

/** The ones with a place in the list. */
const LISTED: readonly ShopParcel['state'][] = ['at_door', 'waiting', 'support', 'held'];

export function RideParcel({ rideId, status, onChanged }: { rideId: string; status: string; onChanged: () => void }) {
  const { t } = useTranslation('admin');
  const mayAct = usePanelCan().can('parcels.act');
  const read = useCallback(() => businessParcelService.get(rideId).catch((err: unknown) => {
    // Not on the server yet: there is nothing to decide.
    if (err instanceof AppError && err.code === 'BUSINESS_UNAVAILABLE') return null;
    throw err;
  }), [rideId]);
  const section = useRecordSection(`${rideId} ${status}`, read);
  const [passing, setPassing] = useState<ShopParcel | null>(null);
  // Read again, it stays where it was.
  const last = useRef<ShopParcel | null>(null);
  if (section.data !== undefined) last.current = section.data;
  const parcel = last.current;
  const listed = parcel !== null && LISTED.includes(parcel.state);
  const shown = section.unavailable || listed || parcel?.state === 'on_board';

  return (
    <>
      {shown && (
        <section className="admin-card mb-8 p-6" aria-labelledby="ride-parcel">
          <h2 id="ride-parcel" className="mb-2 text-lg font-bold">{t('parcels.on_ride')}</h2>
          {section.unavailable ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-full flex-1 text-sm">{t('parcels.on_ride_failed')}</p>
              <DialogButton onClick={section.retry}>{t('common.retry')}</DialogButton>
            </div>
          ) : listed ? (
            <>
              <p role="status" className="text-sm font-medium">{t(`parcels.state_${parcel!.state}`)}</p>
              <Link href="/undelivered-parcels" className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-ink underline underline-offset-2">{t('parcels.decide')}</Link>
            </>
          ) : (
            <>
              <p role="status" className="max-w-[70ch] text-sm text-ink-muted">{t('parcels.on_ride_text')}</p>
              {mayAct && <div className="mt-3"><DialogButton disabled={section.loading} onClick={() => setPassing(parcel)}>{t('parcels.support')}</DialogButton></div>}
            </>
          )}
        </section>
      )}
      {passing && <ParcelDialog parcel={{ ...passing, state: 'on_board' }} action="support" onClose={() => setPassing(null)} onChanged={() => { section.retry(); onChanged(); }} />}
    </>
  );
}
