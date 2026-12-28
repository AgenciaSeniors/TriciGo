import type { FareEstimate, Ride } from '@tricigo/types';

export interface ScheduledPriceMessage {
  key: string;
  defaultValue: string;
  pct?: number;
  price?: string;
  previous?: string;
}

/** A forecast note describes the selected quote, not the weather of the current hour. */
export function scheduledForecastMessage(fare: FareEstimate | null | undefined, format: (cup: number) => string): ScheduledPriceMessage | null {
  if (!fare?.is_forecast) return null;
  if (fare.forecast_source !== 'forecast' || fare.forecast_pop == null) {
    return { key: 'schedule.forecast_none', defaultValue: 'Todavía no hay pronóstico para esa hora. Este precio no incluye recargo por lluvia.' };
  }
  if (fare.surge_multiplier > 1 && fare.forecast_pop >= 0.5) {
    return { key: 'schedule.forecast_applied', pct: Math.round(fare.forecast_pop * 100),
      defaultValue: 'Incluye recargo por lluvia: el pronóstico da {{pct}} % de probabilidad.' };
  }
  if (fare.forecast_pop >= 0.3 && fare.forecast_pop < 0.5 && fare.fare_if_rain_cup !== undefined) {
    return { key: 'schedule.forecast_possible', price: format(fare.fare_if_rain_cup), defaultValue: 'Si llueve, puede subir hasta {{price}}.' };
  }
  return null;
}

type ScheduledPriceRide = Pick<Ride, 'is_scheduled' | 'status' | 'pickup_at' | 'estimated_fare_cup' | 'discount_amount_cup'
  | 'scheduled_quoted_fare_cup' | 'scheduled_repriced_fare_cup' | 'scheduled_price_rose'>;

/** Only server-owned projections establish the right; the cancellation RPC rechecks under lock. */
export function canCancelScheduledPriceRise(ride: Partial<ScheduledPriceRide> | null | undefined): boolean {
  return !!ride?.is_scheduled && ride.scheduled_price_rose === true && !ride.pickup_at
    && ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup'].includes(ride.status ?? '');
}

/** Support can change the vehicle after the price rose: the right to cancel stays, and the price may be lower now. */
export function scheduledPriceIsHigher(ride: Partial<ScheduledPriceRide>): boolean {
  const now = Math.max((ride.estimated_fare_cup ?? 0) - (ride.discount_amount_cup ?? 0), 0);
  return ride.scheduled_quoted_fare_cup != null && now > ride.scheduled_quoted_fare_cup;
}

export function scheduledRidePriceMessage(ride: Partial<ScheduledPriceRide>, format: (cup: number) => string): ScheduledPriceMessage | null {
  if (!ride.is_scheduled) return null;
  const next = ride.scheduled_repriced_fare_cup == null ? null
    : Math.max((ride.estimated_fare_cup ?? 0) - (ride.discount_amount_cup ?? 0), 0);
  const previous = ride.scheduled_quoted_fare_cup;
  if (next != null) {
    return previous != null && next !== previous
      ? { key: 'schedule.updated_price', price: format(next), previous: format(previous), defaultValue: 'Precio actualizado: {{price}} (antes {{previous}})' }
      : { key: 'schedule.final_price', price: format(next), defaultValue: 'Precio: {{price}}' };
  }
  return { key: 'schedule.estimated_price', price: format(previous ?? Math.max((ride.estimated_fare_cup ?? 0) - (ride.discount_amount_cup ?? 0), 0)), defaultValue: 'Precio estimado: {{price}}' };
}
