import type { BadgeTone } from '@/components/ui/Badge';

const ON_THE_WAY = { textKey: 'active_ride_banner.status_on_the_way', tone: 'orange' } as const;

/** What a shop reads of each step of a shipment (rides.status). */
export const SHIPMENT_STATES: Record<string, { textKey: string; tone: BadgeTone; over?: true }> = {
  searching: { textKey: 'active_ride_banner.status_searching', tone: 'amber' },
  accepted: ON_THE_WAY,
  driver_en_route: ON_THE_WAY,
  arrived_at_pickup: { textKey: 'business_shipment.at_pickup', tone: 'orange' },
  in_progress: { textKey: 'active_ride_banner.status_in_progress_delivery', tone: 'orange' },
  arrived_at_destination: { textKey: 'active_ride_banner.status_arriving_delivery', tone: 'orange' },
  completed: { textKey: 'business_shipment.delivered', tone: 'green', over: true },
  canceled: { textKey: 'business_shipment.canceled', tone: 'red', over: true },
  disputed: { textKey: 'business_shipment.disputed', tone: 'amber', over: true },
};
