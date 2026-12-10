import { describe, expect, it } from 'vitest';
import { androidChannelFor, RIDE_OFFERS_CHANNEL_ID, RIDES_CHANNEL_ID } from './push-channels';
import * as app from '../../../packages/utils/src/pushChannels';

describe('Android push channels (TG-40)', () => {
  it('sends a ride offer on its own channel', () => {
    expect(androidChannelFor('ride_offer')).toBe('ride_offers');
  });

  it.each(['ride', 'ride_matching', 'system', 'chat', 'promo', 'campaign', undefined, null])(
    'sends %s on the rides channel',
    (category) => {
      expect(androidChannelFor(category)).toBe('rides');
    },
  );

  // The apps create these channels and send-push names them. A name that differs on one side
  // does not fail anywhere: Android shows the push on expo-notifications' fallback channel.
  it('names the same channels the driver app creates', () => {
    expect(RIDES_CHANNEL_ID).toBe(app.RIDES_CHANNEL_ID);
    expect(RIDE_OFFERS_CHANNEL_ID).toBe(app.RIDE_OFFERS_CHANNEL_ID);
  });
});
