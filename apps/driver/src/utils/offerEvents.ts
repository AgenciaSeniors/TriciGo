import { trackValidationEvent } from '@tricigo/api';
import { offerDeadlineMs, offerSecondsLeft } from './offerCountdown';

/**
 * Offer funnel events (TG-34). With driver_ride_rejected and driver_ride_offer_expired they tell,
 * for each offer, whether it reached the app and whether the driver could see it. Read by
 * scripts/sql/offer-funnel.sql. Fire-and-forget: a lost event never blocks the offer.
 */
export const OFFER_RECEIVED_EVENT = 'driver_ride_offer_received';
export const OFFER_SHOWN_EVENT = 'driver_ride_offer_shown';

export type OfferSource = 'realtime' | 'poll';

export interface OfferReceivedProps {
  source: OfferSource;
  /** AppState.currentState when the offer entered the list: 'active', 'background', 'inactive'. */
  app_state: string;
  seconds_left: number;
}

export interface OfferShownProps {
  seconds_left: number;
  distance_km: number | null;
  /** Null when the card did not say it (a company's shipment). */
  net_earnings: number | null;
}

export function offerReceivedProps(
  expiresAt: string | null | undefined,
  source: OfferSource,
  appState: string,
  serverNowMs: number,
): OfferReceivedProps {
  return {
    source,
    app_state: appState,
    seconds_left: offerSecondsLeft(offerDeadlineMs(expiresAt, serverNowMs), serverNowMs),
  };
}

function send(event: string, props: object, rideId: string): void {
  try {
    void Promise.resolve(trackValidationEvent(event, props as Record<string, unknown>, rideId)).catch(() => {});
  } catch {
    // Analytics never breaks the offer flow.
  }
}

export function reportOfferReceived(rideId: string, props: OfferReceivedProps): void {
  send(OFFER_RECEIVED_EVENT, props, rideId);
}

export function reportOfferShown(rideId: string, props: OfferShownProps): void {
  send(OFFER_SHOWN_EVENT, props, rideId);
}
