import { resolve } from 'node:path';
import { cardTintSuite } from '../../../../tools/vitest/card-tints';

// TG-7. These four are peach in light and the usual navy of a Card in dark, where they read well. Any other
// card with its own colour is a TintedCard.
cardTintSuite(resolve(__dirname, '../..'), {
  'app/profile/corporate.tsx': ['corporate.billing_total_rides'],
  'app/profile/referral.tsx': ['profile.referral_your_code'],
  'app/wallet/gift.tsx': ['gift.your_balance', 'gift.my_code'],
});
