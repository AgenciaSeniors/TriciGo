import type { Ride } from '@tricigo/types';
import type { RideFareRecord } from '@tricigo/utils';
import { rideService } from '../services/ride.service';
import { useRetriedRead } from './useRetriedRead';

type FareRide = Pick<Ride, 'id' | 'created_at' | 'estimated_fare_cup'>
  & Partial<Pick<Ride, 'is_scheduled' | 'scheduled_at' | 'fare_raise_cup' | 'final_fare_cup'>>;

/**
 * TG-36: what the server recorded about a ride's price besides its row (the stops, the airport,
 * the time band), for rideFareBreakdown. Null while it is not known: the amounts of the row add up
 * on their own, so a screen shows them at once and says the rest when it arrives. A price that
 * changes (a stop, a raise, the end) is read again.
 */
export function useRideFareRecord(ride: FareRide | null | undefined): RideFareRecord | null {
  const key = ride ? [ride.id, ride.estimated_fare_cup, ride.fare_raise_cup ?? 0, ride.final_fare_cup ?? ''].join(':') : null;
  return useRetriedRead(key, () => rideService.getRideFareRecord(ride!));
}
