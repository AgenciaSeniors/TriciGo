import { resolve } from 'node:path';
import { cardTintSuite } from '../../../../tools/vitest/card-tints';

// TG-7. Four filled cards use a light accent and inherit the dark surface.
// Keep these visible until design confirms the intended dark colors. Any
// removed or additional override, even within the same screen, needs review.
const inherited = "bg-primary-50 (dark) loses to Card's dark:bg-cuban-dark-elev1";

cardTintSuite(resolve(__dirname, '../..'), [
  `app/profile/corporate.tsx: ${inherited}`,
  `app/profile/referral.tsx: ${inherited}`,
  `app/wallet/gift.tsx: ${inherited}`,
  `app/wallet/gift.tsx: ${inherited}`,
]);
