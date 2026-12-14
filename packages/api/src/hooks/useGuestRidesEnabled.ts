import { useEffect, useState } from 'react';
import type { Ride } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { rideService } from '../services/ride.service';

/** 00769 stores this switch in platform_config, with a JSON boolean. */
export async function getGuestRidesEnabled(): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseClient()
      .from('platform_config').select('value').eq('key', 'guest_rides_enabled').maybeSingle();
    return !error && data?.value === true;
  } catch {
    return false;
  }
}

export function useGuestRidesEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let current = true;
    void getGuestRidesEnabled().then((value) => { if (current) setEnabled(value); });
    return () => { current = false; };
  }, []);
  return enabled;
}

/** Load the rider's own display label without putting guest contact on Ride. */
export function useRideGuestLabel(ride: Ride | null, userId: string | null | undefined, enabled: boolean) {
  const rideId = enabled && ride?.requester_rides_along === false && ride.customer_id === userId ? ride.id : null;
  const [guest, setGuest] = useState<{ rideId: string; userId: string; name: string } | null>(null);
  useEffect(() => {
    if (!rideId || !userId) return;
    let current = true;
    void rideService.getRideGuestDetails(rideId).then((details) => {
      if (current) setGuest(details ? { rideId, userId, name: details.passenger_display_name } : null);
    }).catch(() => { if (current) setGuest(null); });
    return () => { current = false; };
  }, [rideId, userId]);
  return {
    isGuest: !!rideId,
    name: guest?.rideId === rideId && guest.userId === userId ? guest.name : null,
  };
}
