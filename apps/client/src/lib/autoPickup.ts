// TG-355: the only place that writes the automatic pickup and the shared
// "where the rider is" (latest fix + the AsyncStorage cache). Every writer
// (home screen, service picker, focus refresh, request check, search origin,
// map centre) passes the number its read took from beginPositionRead, so only
// the latest position may be written. See lib/freshPickup for the rules.
import i18next from 'i18next';
import { haversineDistance, reverseGeocode } from '@tricigo/utils';
import { useRideStore } from '@/stores/ride.store';
import {
  PICKUP_SAME_SPOT_M,
  claimAutoPickupWrite,
  claimFollow,
  getLatestFixVersion,
  isAutomaticPickup,
  setLatestFixFollower,
  type LatLng,
} from '@/lib/freshPickup';
import { recordFix } from '@/lib/userLocation';

export { recordFix };

/** Only while the rider is choosing a trip (and no paused booking waits). */
export function canUpdateAutoPickup(): boolean {
  const s = useRideStore.getState();
  if (s.activeRide) return false;
  // A booking paused behind another screen (several rides): its draft waits as it is.
  if (s.bookingStep && s.bookingStep !== s.flowStep) return false;
  return s.flowStep === 'idle' || s.flowStep === 'selecting' || s.flowStep === 'reviewing';
}

function storeAutoPickup(address: string, location: LatLng): void {
  const store = useRideStore.getState();
  store.setPrefetchedPickup({ address, location });
  if (canUpdateAutoPickup() && isAutomaticPickup(store.draft.pickup)) store.setAutoPickup(address, location);
}

/**
 * Write the automatic pickup for this read. False when the point is not the
 * latest position (a newer fix superseded it) or a later read wrote the
 * pickup; the latest fix is then followed instead (followLatestFix), so a
 * superseded point is never written and an empty pickup still fills. The
 * draft follows only while its pickup is still automatic; the prefetched
 * copy (one-tap booking) follows anyway.
 */
export function writeAutoPickup(readId: number, address: string, location: LatLng): boolean {
  if (!claimAutoPickupWrite(readId, location)) {
    void followLatestFix();
    return false;
  }
  storeAutoPickup(address, location);
  return true;
}

/**
 * Move the automatic pickup to the latest fix, under that fix's version: the
 * address is looked up and written only while that fix is still the latest.
 * Nothing happens for a pickup the rider chose, outside the booking flow, or
 * when the pickup is already on the latest fix's spot.
 */
export async function followLatestFix(
  geocode: (loc: LatLng) => Promise<string | null> = (loc) => reverseGeocode(loc.latitude, loc.longitude),
): Promise<boolean> {
  const detecting = i18next.t('rider:home.detecting_address', { defaultValue: 'Detectando dirección...' });
  for (let round = 0; round < 3; round += 1) {
    const latest = getLatestFixVersion();
    if (!latest) return false;
    if (!canUpdateAutoPickup()) return false;
    const current = useRideStore.getState().draft.pickup;
    if (!isAutomaticPickup(current)) return false;
    if (current && current.address !== detecting
      && haversineDistance(current.location, latest.location) < PICKUP_SAME_SPOT_M) return false;
    if (!claimFollow(latest.version)) return false;
    let address: string | null = null;
    try { address = await geocode(latest.location); } catch { /* coordinates below */ }
    // A newer fix came while the address was looked up: follow that one.
    if (getLatestFixVersion()?.version !== latest.version) continue;
    if (!canUpdateAutoPickup() || !isAutomaticPickup(useRideStore.getState().draft.pickup)) return false;
    if (!claimAutoPickupWrite(latest.version, latest.location)) return false;
    storeAutoPickup(
      address || `${latest.location.latitude.toFixed(5)}, ${latest.location.longitude.toFixed(5)}`,
      latest.location,
    );
    return true;
  }
  return false;
}

// ── A newer position that no pickup read took (map centre, search origin) ──

let heldChecks = 0;
let followPending = false;

function followNow(): void {
  void followLatestFix().catch(() => { /* never block booking */ });
}

/**
 * TG-355 B2: a newer accepted position reconciles the automatic pickup, the
 * same way a GPS read that writes the pickup does (a pickup the rider chose
 * and a paused booking stay: followLatestFix checks both). While a request
 * check reads where the rider is, the pickup it is checking stays as the
 * rider saw it; the follow runs right after the check, so the question and
 * the confirmation compare against what was tapped.
 */
setLatestFixFollower(() => {
  if (heldChecks > 0) {
    followPending = true;
    return;
  }
  followNow();
});

/** Hold map-driven follows while a request check runs; call the returned function when it ends. */
export function holdAutoFollow(): () => void {
  heldChecks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    heldChecks -= 1;
    if (heldChecks === 0 && followPending) {
      followPending = false;
      followNow();
    }
  };
}
