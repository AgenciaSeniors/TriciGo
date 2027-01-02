import type { Ride } from '@tricigo/types';
import { rideCharge, type DriverFareMoney } from '@tricigo/utils';
import { rideService } from '../services/ride.service';
import { useRetriedReadState, type RetriedRead } from './useRetriedRead';

/**
 * TG-36: the commission the server charged and the promotion subsidy it paid the driver, for
 * driverFare. Null while they are not known (or the ride was not charged): the screen shows the
 * fare and leaves out the commission and what stays, instead of working them out. `failed` and `retry`
 * are for saying that it could not be read, with "Reintentar" (SubsidyUnreadNotice).
 */
export function useDriverFareMoney(ride: Pick<Ride, 'id' | 'status' | 'final_fare_cup'> | null | undefined): RetriedRead<DriverFareMoney> {
  const key = ride && rideCharge(ride).kind === 'charged' ? [ride.id, ride.final_fare_cup].join(':') : null;
  return useRetriedReadState(key, () => rideService.getDriverFareMoney(ride!.id));
}
