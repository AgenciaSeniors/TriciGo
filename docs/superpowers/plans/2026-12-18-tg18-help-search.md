# TG-18 · Help search across rider and web

Compare real Help search results for accented and unaccented Spanish and
Portuguese text and an English control. Wait for the native debounce and
verify that an unrelated question is absent. Use synthetic reads only.
Do not change tickets, the web accordion, or the support and ride services.
The native route calls both services and requires review before edits.
Document any failure, propose matching behavior and prepare tests.

## TG-266 · Reproduction and proposed change

On fa0d993e the native Help filter lowercases the query, translated
question and interpolated answer. The web page also decomposes Unicode
and strips combining marks. The rider tests below wait for the unrelated
seventh question to disappear after the 300 ms debounce. Spanish
CANCELACION and Portuguese AVALIACAO dropped the third result. Both
accented forms and English CANCELLATION passed. The existing web suite
includes the Spanish unaccented regression and passed 4/4. Rider
helpCancellation and supportTickets passed 12/12. No device was used.

### Plan review pending

The rider route imports rideService, supportService and useSupportPhones.
Review those dependencies with the route before touching it. The opposite
model runner is unavailable in this environment. No implementation has
been approved or included.

1. Reuse the web comparison rule for search only. Trim the query, normalize
   each input to NFD, remove combining marks and lowercase. Preserve the
   original display strings. Keep the existing debounce and empty query
   behavior. Match questions and interpolated answers separately.
2. Do not change support requests, phone labels, session handling or ride
   history. Exercise blank search, no matches, clearing the query, language
   changes and both question and answer matches before and after the change.
3. Place the probe below in
   `apps/client/src/screens/__tests__/helpSearchParity.screen.test.tsx`
   in a disposable worktree. Run
   `pnpm --filter @tricigo/client exec vitest run helpSearchParity.screen helpCancellation.screen supportTickets.screen --maxWorkers=1`.
   After approval, include it as a regression and require all five probe
   cases to pass. Recheck the web suite and both device keyboards.
   Rollback is limited to the filter and its test.

```tsx
import { describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getField, typeInto, waitFor, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';

it.each([
  ['es', 'CANCELACION'], ['es', 'CANCELACIÓN'],
  ['pt', 'AVALIACAO'], ['pt', 'AVALIAÇÃO'],
  ['en', 'CANCELLATION'],
])('finds a FAQ answer in %s with %s', async (language, term) => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer' } as User;
  await backend.signIn(rider);
  useAuthStore.getState().setUser(rider);
  await i18n.changeLanguage(language);
  await renderScreen(HelpScreen);
  const t = i18n.getFixedT(language, 'common');
  const other = t('profile.faq_q7');
  expect(screenText()).toContain(other);
  await typeInto(getField(t('profile.help_search_faqs')), term);
  await waitFor(() => expect(screenText()).not.toContain(other));
  expect(screenText()).toContain(t('profile.faq_q3'));
});
```
