'use client';

// The parcels of the businesses that a driver picked up and could not deliver (00873, TG-447). The server gives first
// the ones that wait for the team. A driver is standing with each of them, so the list is read again on its own.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, PackageCheck, RefreshCw } from 'lucide-react';
import { AppError, businessParcelService, type OpenParcel } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import { DataEmptyState } from '@/components/data/DataEmptyState';
import { PageTitle } from '@/components/panel/PageTitle';
import { ParcelDialog, parcelActions, type ParcelAction } from '@/components/parcels/ParcelDialog';
import { formatAdminDate } from '@/lib/formatDate';
import { usePanelCan } from '@/lib/usePanelCan';

const READ_MS = 30_000;
const TONE: Record<OpenParcel['state'], string> = {
  support: 'bg-red-500/10 text-red-700 dark:text-red-400',
  held: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  waiting: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  at_door: 'bg-surface-sunken text-ink-muted',
};

export default function UndeliveredParcelsPage() {
  const { t } = useTranslation('admin');
  const mayAct = usePanelCan().can('parcels.act');
  const [parcels, setParcels] = useState<OpenParcel[] | null>(null);
  const [loading, setLoading] = useState(true);
  /** The newest read failed. With parcels on the page, they are the last ones known. */
  const [error, setError] = useState<unknown>(null);
  const [open, setOpen] = useState<{ parcel: OpenParcel; action: ParcelAction } | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const list = await businessParcelService.ops.list();
      if (mine !== request.current) return;
      setParcels(list);
      setError(null);
    } catch (err) {
      if (mine === request.current) setError(err ?? true);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); return () => { request.current += 1; }; }, [load]);
  // From its last answer: a slow one is not dropped for the next.
  useEffect(() => {
    if (loading) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load(); }, READ_MS);
    return () => clearInterval(timer);
  }, [loading, load]);

  const facts = (parcel: OpenParcel): [string, string | null][] => [
    [t('parcels.what'), parcel.reason && t(`parcels.reason_${parcel.reason}`)],
    [t('parcels.note'), parcel.note],
    [t('parcels.reported_at'), parcel.reported_at && formatAdminDate(parcel.reported_at)],
    [t('parcels.since'), formatAdminDate(parcel.state_since)],
    [t('parcels.destination'), parcel.dropoff_address],
    // Who reports that nobody is there says it from the door.
    [t('parcels.distance'), parcel.reported_at && (parcel.report_distance_m === null ? t('parcels.distance_unknown') : t('parcels.distance_m', { n: parcel.report_distance_m }))],
    [t('parcels.told'), parcel.instructions],
    [t('parcels.return_failed'), parcel.return_status === 'failed' ? parcel.return_failure ?? t('parcels.return_failed_unknown') : null],
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-full flex-1">
          <PageTitle eyebrow={t('parcels.eyebrow')}>{t('sidebar.undelivered_parcels')}</PageTitle>
          <p className="mt-0.5 max-w-[80ch] text-12.5 text-ink-muted">{t('parcels.description')}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-12.5 font-medium text-ink transition-colors hover:bg-surface-sunken disabled:cursor-wait disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {t('parcels.reload')}
        </button>
      </div>

      {error !== null && parcels && <p role="alert" className="rounded-lg border border-line bg-surface-elevated p-3 text-sm font-medium text-red-700 dark:text-red-400">{t('parcels.stale')}</p>}

      {!parcels && (error !== null ? (
        <div className="rounded-xl border border-line bg-surface-elevated">
          <DataEmptyState icon={AlertTriangle} tone="warning" title={t('parcels.failed')} body={error instanceof AppError && error.code === 'BUSINESS_UNAVAILABLE' ? t('parcels.unavailable') : getErrorMessage(error)} action={{ label: t('common.retry'), onClick: () => void load() }} />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" aria-busy="true" aria-label={t('common.loading')}>
          {[0, 1].map((i) => <div key={i} className="h-60 animate-pulse rounded-xl border border-line bg-surface-sunken/60" />)}
        </div>
      ))}

      {parcels?.length === 0 && (
        <div className="rounded-xl border border-line bg-surface-elevated">
          <DataEmptyState icon={PackageCheck} tone="success" title={t('parcels.empty')} body={t('parcels.empty_text')} />
        </div>
      )}

      {parcels && parcels.length > 0 && (
        <ul className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2" aria-label={t('sidebar.undelivered_parcels')}>
          {parcels.map((parcel) => {
            const actions = mayAct ? parcelActions(parcel) : [];
            return (
              <li key={parcel.ride_id} className="rounded-xl border border-line bg-surface-elevated p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="max-w-full flex-1 break-words text-sm font-semibold text-ink">
                    <Link href={`/businesses/${parcel.corporate_account_id}`} className="hover:underline">{parcel.business_name}</Link>
                  </h2>
                  <span className={`rounded-full px-2.5 py-1 text-12 font-medium ${TONE[parcel.state]}`}>{t(`parcels.state_${parcel.state}`)}</span>
                </div>
                {parcel.kind === 'return' && <p className="mt-1 text-12.5 text-ink-muted">{t('parcels.is_return')}</p>}
                <dl className="mt-3 grid gap-2 text-sm">
                  {facts(parcel).map(([name, value]) => value && (
                    <div key={name}><dt className="text-12 text-ink-muted">{name}</dt><dd className="whitespace-pre-line break-words text-ink">{value}</dd></div>
                  ))}
                </dl>
                {parcel.return_status === 'authorized' && <p className="mt-3 text-sm font-medium text-ink">{t('parcels.return_coming')}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {actions.map((action) => (
                    <button
                      key={action}
                      type="button"
                      onClick={() => setOpen({ parcel, action })}
                      className={`min-h-11 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${action === 'return' ? 'bg-primary-500 text-black hover:bg-primary-400' : 'border border-line-strong bg-surface text-ink hover:bg-surface-sunken'}`}
                    >
                      {t(`parcels.${action}`)}
                    </button>
                  ))}
                  <Link href={`/rides/${parcel.ride_id}`} className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium text-ink underline underline-offset-2">{t('parcels.ride')}</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {open && <ParcelDialog key={`${open.parcel.ride_id} ${open.action}`} parcel={open.parcel} action={open.action} onClose={() => setOpen(null)} onChanged={() => { void load(); }} />}
    </div>
  );
}
