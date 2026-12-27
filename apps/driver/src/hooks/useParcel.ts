// ============================================================
// A parcel of the business pilot that cannot be delivered (TG-447, S13b)
//
// The server decides and the shop or support can answer at any moment, so the state is asked for every
// 15 s while the driver has the parcel, and when the app comes back to the front. A ride that is not of the
// pilot, or a server without the pilot, answers null once and is not asked again. Once a ride was a parcel it
// stays one: a null after that is a bad moment of the server, not a reason to give the cancel back.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { AppError, parcelRefusal, parcelService, type DriverParcel, type ParcelReason, type ParcelRefusal } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

const POLL_MS = 15_000;
const WITH_DRIVER = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];

type Position = { latitude: number; longitude: number } | null;
/** What was asked for is done, or why not. */
export type ParcelOutcome = 'ok' | ParcelRefusal | 'offline' | 'failed';

export function useParcel(ride: Pick<Ride, 'id' | 'status' | 'ride_mode' | 'corporate_account_id'> | null) {
  const rideId = ride && ride.ride_mode === 'cargo' && ride.corporate_account_id && WITH_DRIVER.includes(ride.status) ? ride.id : null;
  const status = ride?.status;
  // `at` is this phone's clock when the answer came: only the time since then is counted with it.
  const [read, setRead] = useState<{ rideId: string; parcel: DriverParcel | null; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = useRef<string | null>(null);
  current.current = rideId;
  // Every read takes a number and only a newer one than the last applied counts, so on a slow line the older
  // of two cannot win. An action takes everything asked before its start and before its end.
  const asked = useRef(0);
  const applied = useRef(0);
  const acting = useRef(false);

  const refresh = useCallback(async () => {
    if (!rideId || acting.current) return;
    const mine = ++asked.current;
    try {
      const parcel = await parcelService.get(rideId);
      if (current.current !== rideId || mine <= applied.current) return;
      applied.current = mine;
      setRead((last) => (!parcel && last?.rideId === rideId && last.parcel ? last : { rideId, parcel, at: Date.now() }));
    } catch (err) {
      logger.warn('[parcel] could not read the state', { rideId, error: String(err) });
    }
  }, [rideId]);

  // null for this ride: not of the pilot. Anything else, or no answer yet, is asked again.
  const notPilot = read?.rideId === rideId && read.parcel === null;
  useEffect(() => { void refresh(); }, [refresh, status]);
  useEffect(() => {
    if (!rideId || notPilot) return;
    const timer = setInterval(() => { void refresh(); }, POLL_MS);
    const front = AppState.addEventListener('change', (s) => { if (s === 'active') void refresh(); });
    return () => { clearInterval(timer); front.remove(); };
  }, [rideId, notPilot, refresh]);

  const act = useCallback(async (send: (id: string) => Promise<DriverParcel | null>): Promise<ParcelOutcome> => {
    if (!rideId || acting.current) return 'failed';
    acting.current = true;
    applied.current = asked.current;
    setBusy(true);
    let outcome: ParcelOutcome = 'ok';
    let known = false;
    try {
      const parcel = await send(rideId);
      known = !!parcel;
      if (parcel && current.current === rideId) setRead({ rideId, parcel, at: Date.now() });
    } catch (err) {
      outcome = parcelRefusal(err) ?? (err instanceof AppError && err.code === 'NETWORK_ERROR' ? 'offline' : 'failed');
      logger.warn('[parcel] not done', { rideId, outcome, error: String(err) });
    }
    acting.current = false;
    applied.current = asked.current;
    setBusy(false);
    // The answer may have been lost, or somebody else moved the parcel: the server says where it is.
    if (!known) void refresh();
    return outcome;
  }, [rideId, refresh]);

  return {
    parcel: rideId && read?.rideId === rideId ? read.parcel : null,
    /** The server answered for this ride: only then a null `parcel` says that it is not of the pilot. */
    known: rideId != null && read?.rideId === rideId,
    readAt: read?.at ?? 0,
    busy,
    refresh,
    startAbsence: (at: Position) => act((id) => parcelService.startAbsence(id, at)),
    logFailedContact: (attemptId: string) => act((id) => parcelService.logFailedContact(id, attemptId)),
    report: (reason: ParcelReason, note: string | null, at: Position) => act((id) => parcelService.report(id, reason, note, at)),
  };
}
