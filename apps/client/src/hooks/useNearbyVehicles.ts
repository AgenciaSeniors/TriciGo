import { useState, useEffect } from 'react';
import { nearbyService } from '@tricigo/api';
import type { NearbyVehicle, VehicleType } from '@tricigo/types';

export function useNearbyVehicles(
  lat: number | null | undefined,
  lng: number | null | undefined,
  /** Only this type. Without it the server leaves bicycles out: they take no passengers (00781). */
  vehicleType: VehicleType | null = null,
) {
  const [vehicles, setVehicles] = useState<NearbyVehicle[]>([]);

  useEffect(() => {
    if (lat == null || lng == null) {
      if (__DEV__) console.log('[useNearbyVehicles] skip — no pickup lat/lng');
      setVehicles([]);
      return;
    }

    // Two answers can be on their way at once, and the one of the pickup before may come last: the
    // vehicles, and the minutes of each service, were the ones of the other place (TG-8).
    let asked = 0;
    let shown = 0;
    let closed = false;
    const fetchNearby = async () => {
      const request = ++asked;
      try {
        const result = await nearbyService.findNearbyVehicles({
          lat, lng, vehicleType, radiusM: 5000, limit: 30,
        });
        if (__DEV__) console.log('[useNearbyVehicles] fetched', { count: result.length, first: result[0] });
        if (closed || request < shown) return;
        shown = request;
        setVehicles(result);
      } catch (err) {
        console.warn('[useNearbyVehicles] failed', String(err));
      }
    };

    // Polling only. Riders cannot read other drivers' driver_profiles rows
    // (RLS: own row or admin), so a postgres_changes subscription on that
    // table never delivered a position here and only cost the database work.
    void fetchNearby();
    const interval = setInterval(fetchNearby, 15000);
    return () => {
      closed = true;
      clearInterval(interval);
    };
  }, [lat, lng, vehicleType]);

  return vehicles;
}
