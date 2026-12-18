import { useEffect, useSyncExternalStore } from 'react';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { closeRevision, closeStorageReady, closeStorageHasError, getPendingRideCloses, loadPendingRideCloses, subscribeRideClose } from '@/services/pendingRideClose';

export function useRideCloseState() {
  const driverId = useDriverStore((s) => s.profile?.id);
  const trip = useDriverRideStore((s) => s.activeTrip);
  const claim = useDriverRideStore((s) => trip && driverId ? s.closeClaims[`${driverId}|${trip.id}`] : undefined);
  useSyncExternalStore(subscribeRideClose, closeRevision, closeRevision);
  useEffect(() => { if (driverId) void loadPendingRideCloses(driverId); }, [driverId]);
  const markers = driverId ? getPendingRideCloses(driverId) : [];
  return { driverId, markers, storageError: !!driverId && closeStorageHasError(driverId), marker: markers.find((m) => m.rideId === trip?.id), busy: !!claim,
    ready: !!driverId && closeStorageReady(driverId) };
}
