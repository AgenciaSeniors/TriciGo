import { resolve } from 'node:path';
import { cardTintSuite } from '../../../../tools/vitest/card-tints';

// TG-7. Only these four light accents inherit the dark Card background.
cardTintSuite(resolve(__dirname, '../..'), {
  'app/profile/corporate.tsx': ['corporate.billing_total_rides'],
  'app/profile/referral.tsx': ['profile.referral_your_code'],
  'app/wallet/gift.tsx': ['gift.your_balance', 'gift.my_code'],
});
