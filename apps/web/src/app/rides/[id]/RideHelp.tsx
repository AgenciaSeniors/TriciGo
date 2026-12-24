'use client';

// What the two forms about a past ride share ("Disputar viaje" and "Reportar objeto perdido"): who
// is asking, the ride and the report it may already have, and the screens that are not the form.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { rideService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { RideWithDriver } from '@tricigo/types';
import { useRidePageSession } from '@/hooks/useRidePageSession';
import { redirectToLogin } from '@/lib/loginReturn';
import { BackIcon, CheckIcon } from '../../track/icons';
import '../../track/[id]/track.css';
import '../rides.css';

interface RideHelpState<T> {
  rideId: string | undefined;
  userId: string | null;
  ride: RideWithDriver | null;
  /** The report of this kind the ride already has: there is one per ride. */
  existing: T | null;
  state: 'loading' | 'failed' | 'ready';
  retry: () => void;
}

/** Who is asking and about which ride. `key` changes with any of them: a form half written for one never reaches another. */
export interface RideHelpScope {
  rideId: string | undefined;
  userId: string | null;
}

export function useRideHelpScope(): RideHelpScope & { key: string } {
  const router = useRouter();
  const rideId = useParams()?.id as string | undefined;
  const { userId, authLoading } = useRidePageSession();
  useEffect(() => {
    if (!authLoading && !userId) redirectToLogin(router);
  }, [authLoading, userId, router]);
  return { rideId, userId, key: `${rideId ?? ''}/${userId ?? ''}` };
}

/**
 * The ride and its report. The report is read with the ride: when that read failed, the form used to
 * open as if there were none, and the person wrote it all to be refused at the end.
 */
export function useRideHelp<T>({ rideId, userId }: RideHelpScope, readExisting: (rideId: string) => Promise<T | null>): RideHelpState<T> {
  const [read, setRead] = useState<{ state: 'loading' | 'failed' | 'ready'; ride: RideWithDriver | null; existing: T | null }>({ state: 'loading', ride: null, existing: null });
  const [attempt, setAttempt] = useState(0);
  const existingOf = useRef(readExisting);

  useEffect(() => {
    if (!userId || !rideId) return;
    let left = false;
    Promise.all([rideService.getRideWithDriver(rideId), existingOf.current(rideId)])
      .then(([ride, existing]) => { if (!left) setRead({ state: 'ready', ride, existing }); })
      .catch(() => { if (!left) setRead({ state: 'failed', ride: null, existing: null }); });
    return () => { left = true; };
  }, [userId, rideId, attempt]);

  const retry = useCallback(() => { setRead({ state: 'loading', ride: null, existing: null }); setAttempt((n) => n + 1); }, []);
  return { rideId, userId, ...read, retry };
}

/** The page of a form about a ride: the way back and its title. */
export function RideHelpPage({ rideId, title, children }: { rideId: string | undefined; title: string; children: ReactNode }) {
  const { t } = useTranslation('rider');
  return (
    <main className="page-main rides-page">
      <div className="page-container">
        <Link href={`/rides/${rideId ?? ''}`} className="track-back-link">
          <BackIcon size={18} /> {t('dispute.back_to_ride', { defaultValue: 'Volver al viaje' })}
        </Link>
        <h1 className="rides-heading">{title}</h1>
        {children}
      </div>
    </main>
  );
}

interface RideHelpNoticeProps {
  title: string;
  description?: string;
  /** `alert` when something failed. */
  alert?: boolean;
  /** What the person can do from here, the main one first. */
  children?: ReactNode;
}

/** Instead of the form: it did not load, it does not apply to this ride, or it is already done. */
export function RideHelpNotice({ title, description, alert = false, children }: RideHelpNoticeProps) {
  return (
    <section className="track-card ride-help-notice">
      <p className="track-card-title" role={alert ? 'alert' : undefined}>{title}</p>
      {description && <p className="track-text">{description}</p>}
      {children && <div className="track-buttons track-buttons--stacked">{children}</div>}
    </section>
  );
}

/** The report went out. */
export function RideHelpSent({ rideId, title, description }: { rideId: string | undefined; title: string; description: string }) {
  const { t } = useTranslation('rider');
  return (
    <main className="page-main track-state">
      <span className="ride-help-done" aria-hidden="true"><CheckIcon size={32} /></span>
      <div role="status">
        <h1 className="rides-heading">{title}</h1>
        <p>{description}</p>
      </div>
      <Link href={`/rides/${rideId ?? ''}`} className="track-btn track-btn--primary">{t('ride.done', { defaultValue: 'Listo' })}</Link>
    </main>
  );
}
