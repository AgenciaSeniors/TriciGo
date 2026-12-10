// Android notification channel for each push (TG-40).
//
// DUPLICATE of the ids in packages/utils/src/pushChannels.ts (Edge Functions cannot import
// @tricigo/utils). push-channels.test.ts fails if they differ.
//
// A ride offer goes on its own channel, which the driver app creates with the highest importance
// and its own vibration (apps/driver/src/hooks/useNotifications.ts), so a driver who mutes the
// other notices keeps hearing the offers. Everything else goes on 'rides'.
//
// An app that has not created 'ride_offers' yet (an install without the update) still shows the
// offer: expo-notifications 55 puts a push for a channel that does not exist on its fallback
// channel, created with high importance (BaseNotificationBuilder.kt).

export const RIDES_CHANNEL_ID = 'rides';
export const RIDE_OFFERS_CHANNEL_ID = 'ride_offers';

export function androidChannelFor(category: string | null | undefined): string {
  return category === 'ride_offer' ? RIDE_OFFERS_CHANNEL_ID : RIDES_CHANNEL_ID;
}
