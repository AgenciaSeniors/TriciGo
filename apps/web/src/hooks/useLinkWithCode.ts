import { businessDeliveryService } from '@tricigo/api';
import { useRead } from '@/lib/useRead';

/**
 * Whether the link and the code of a delivery may go in one message. Not for a shipment of a business: the
 * server sends them apart (00844). Of a delivery that a company pays, nothing is offered until that is known.
 */
export function useLinkWithCode(ride: { id: string; ride_mode?: string | null; corporate_account_id?: string | null } | null): boolean {
  const asked = ride?.ride_mode === 'cargo' && ride.corporate_account_id ? ride.id : null;
  const shipment = useRead(asked, (rideId) => businessDeliveryService.isShipment(rideId));
  return !asked || shipment.data === false;
}
