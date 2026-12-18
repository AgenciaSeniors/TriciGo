import { describe, expect, it } from 'vitest';
import { androidChannelFor, RIDE_OFFERS_CHANNEL_ID, RIDES_CHANNEL_ID, versionHasOffersChannel } from './push-channels';
import * as app from '../../../packages/utils/src/pushChannels';

describe('Android push channels (TG-40)', () => {
  it('sends a ride offer on its own channel only to an app that has it', () => {
    expect(androidChannelFor('ride_offer', true)).toBe('ride_offers');
    expect(androidChannelFor('ride_offer', false)).toBe('rides');
  });

  it.each(['ride', 'ride_matching', 'system', 'chat', 'promo', 'campaign', undefined, null])(
    'sends %s on the rides channel',
    (category) => {
      expect(androidChannelFor(category, true)).toBe('rides');
    },
  );

  it.each(['2.0.0', '2.0.1', '2.10.3', '3.0.0', '10.1.0'])('%s has the channel', (version) => {
    expect(versionHasOffersChannel(version)).toBe(true);
  });

  it.each(['1.8.1', '1.20.0', '0.2.0', '', 'v2.0.0', '2', 'dev', null, undefined])('%s does not, or cannot tell', (version) => {
    expect(versionHasOffersChannel(version)).toBe(false);
  });

  // The apps create these channels and send-push names them. A name that differs on one side fails
  // nowhere: the push goes to a fallback channel, and with the app closed it no longer pops up.
  it('names the same channels the driver app creates', () => {
    expect(RIDES_CHANNEL_ID).toBe(app.RIDES_CHANNEL_ID);
    expect(RIDE_OFFERS_CHANNEL_ID).toBe(app.RIDE_OFFERS_CHANNEL_ID);
  });
});
