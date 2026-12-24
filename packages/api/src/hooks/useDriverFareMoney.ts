import type { Ride } from '@tricigo/types';
import { rideCharge, type DriverFareMoney } from '@tricigo/utils';
import { rideService } from '../services/ride.service';
import { useRetriedRead } from './useRetriedRead';

/**
 * TG-36: the commission the server charged and the promotion subsidy it paid the driver, for
 * driverFare. Null while they are not known (or the ride was not charged): the screen shows the
 * fare and leaves out the commission and what stays, instead of working them out.
 */
export function useDriverFareMoney(ride: Pick<Ride, 'id' | 'status' | 'final_fare_cup'> | null | undefined): DriverFareMoney | null {
  const key = ride && rideCharge(ride).kind === 'charged' ? [ride.id, ride.final_fare_cup].join(':') : null;
  return useRetriedRead(key, () => rideService.getDriverFareMoney(ride!.id));
}
