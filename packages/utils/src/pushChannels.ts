/**
 * Android notification channels the apps create (TG-40).
 *
 * send-push names one of these on every push (`androidChannelFor` in
 * supabase/functions/_shared/push-channels.ts, a copy of these ids: Edge
 * Functions cannot import this package). A push that names a channel the app
 * has not created still arrives, on a fallback channel. With the app open that
 * is expo-notifications' own, with high importance. With the app in the
 * background or closed it is Firebase's, with default importance: it sounds,
 * but nothing pops up. push-channels.test.ts fails if the two copies differ.
 */

/** Every notice except ride offers. Both apps create it. */
export const RIDES_CHANNEL_ID = 'rides';

/**
 * Ride offers, in the driver app. Its own channel so that a driver who mutes
 * the other notices keeps hearing the offers.
 *
 * Android freezes a channel's sound, vibration and importance when the app
 * first creates it: changing them here does nothing on a phone that already
 * has the channel. A custom sound needs a new channel id (and the sound file
 * in the store build).
 */
export const RIDE_OFFERS_CHANNEL_ID = 'ride_offers';
