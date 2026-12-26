// ============================================================
// The stops of the ride in course, for the screen of the ride on the phone and in the app's build
// for the web (TG-8): read, kept up to date, and sorted into the lists their maps and their
// minutes need.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getSupabaseClient, onDeviceReconnect, rideService } from '@tricigo/api';

export interface ActiveRideStop {
  id: string;
  address: string;
  sort_order: number;
  latitude: number;
  longitude: number;
  arrived_at?: string | null;
  departed_at?: string | null;
}

/** Wait before asking again for the stops of the ride after a failed request. */
const RETRY_MS = 5_000;

const NO_STOPS: ActiveRideStop[] = [];

const pointOf = ({ latitude, longitude }: ActiveRideStop) => ({ latitude, longitude });

export function useRideActiveStops(rideId: string | null) {
  // Kept with the ride they are of, so another ride never shows them.
  const [held, setHeld] = useState<{ rideId: string; stops: ActiveRideStop[] } | null>(null);
  const waypoints = held !== null && held.rideId === rideId ? held.stops : NO_STOPS;
  // Only the latest request for the stops may write them.
  const requestRef = useRef(0);
  const refetchRef = useRef<() => void>(() => {});

  // Fetch existing waypoints + subscribe to inserts AND updates (driver arrive/depart)
  useEffect(() => {
    if (!rideId) return;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const refetch = () => {
      clearTimeout(retry);
      const request = ++requestRef.current;
      rideService.getRideWaypoints(rideId)
        .then((wps) => {
          if (closed || request !== requestRef.current) return;
          setHeld({ rideId, stops: wps.map((wp) => ({
            id: wp.id,
            address: wp.address,
            sort_order: wp.sort_order,
            latitude: wp.location.latitude,
            longitude: wp.location.longitude,
            arrived_at: wp.arrived_at ?? null,
            departed_at: wp.departed_at ?? null,
          })) });
        })
        // The first requests of a cold start are often lost, and nothing else
        // asks for the stops until one changes.
        .catch(() => {
          if (!closed && request === requestRef.current) retry = setTimeout(refetch, RETRY_MS);
        });
    };
    refetchRef.current = refetch;
    refetch();
    // The live channel does not deliver what happened while the app was away, or without signal.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') refetch();
    });
    const forgetReconnect = onDeviceReconnect(refetch);

    // Realtime payloads arrive with `location` as opaque GEOGRAPHY
    // hex (no latitude/longitude extracted). Instead of trying to
    // merge partial data, re-fetch the authoritative list through
    // the RPC so the state always has proper lat/lng.
    const channel = rideService.subscribeToWaypoints(rideId, () => refetch(), () => refetch());

    return () => {
      closed = true;
      clearTimeout(retry);
      appState.remove();
      forgetReconnect();
      getSupabaseClient().removeChannel(channel);
    };
  }, [rideId]);

  /** A stop the rider has just added. The list asked for before it was added does not have it: it is asked again. */
  const addStop = useCallback((stop: ActiveRideStop) => {
    // The live channel may have brought it already.
    if (!rideId) return;
    setHeld((now) => ({ rideId, stops: [...(now?.rideId === rideId ? now.stops : []).filter(({ id }) => id !== stop.id), stop] }));
    refetchRef.current();
  }, [rideId]);
  const refetch = useCallback(() => refetchRef.current(), []);

  const all = useMemo(
    () => [...waypoints]
      .filter((w) => typeof w.latitude === 'number' && typeof w.longitude === 'number')
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(pointOf),
    [waypoints],
  );
  // Keep a stop visible until departure, even while the driver waits there.
  const visible = useMemo(
    () => [...waypoints]
      .filter((w) => !w.departed_at && Number.isFinite(w.latitude) && Number.isFinite(w.longitude))
      .sort((a, b) => a.sort_order - b.sort_order),
    [waypoints],
  );
  // TG-71: arrival completes the routing leg. Do not route back through a
  // stop the driver has already marked, even if departure is still pending.
  const pending = useMemo(() => visible.filter((w) => !w.arrived_at).map(pointOf), [visible]);
  /** What the map draws: where, with which number, and how far the driver is with each. */
  const onMap = useMemo(() => {
    let currentAssigned = false;
    return {
      waypointLocations: visible.map(pointOf),
      waypointNumbers: visible.map((w) => w.sort_order),
      waypointStatuses: visible.map((w): 'pending' | 'current' | 'completed' => {
        if (w.arrived_at) return 'completed';
        if (currentAssigned) return 'pending';
        currentAssigned = true;
        return 'current';
      }),
    };
  }, [visible]);

  return { waypoints, all, visible, pending, onMap, addStop, refetch };
}
