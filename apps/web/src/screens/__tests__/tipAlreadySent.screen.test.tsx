// A tip whose answer was lost had been charged, and the person now picks another amount (00818): the
// server refuses it, and the page says what was charged instead of offering the tip once more.
import { expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { TipFlow } from '@/components/TipFlow';

const ANA = '11111111-1111-4111-8111-111111111111';

it('says which tip was charged and takes no other', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const backend = installFakeSupabase();
  await backend.signIn({ id: ANA });
  let answers = 0;
  backend.onPath('/rest/v1/rpc/add_tip_once', () => {
    if (++answers === 1) throw new TypeError('Failed to fetch');
    return json({ code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: '100' }, { status: 400 });
  });
  await renderScreen(() => <TipFlow rideId="44444444-4444-4444-8444-444444444444" userId={ANA} fareCup={1000} />);
  await press(getButton(/^10%/));
  await press(await waitFor(() => getButton(/^20%/)));
  await waitFor(() => expect(screenText()).toContain(tr('ride.tip_already_sent', { ns: 'rider' })));
  expect(screenText()).toContain(tr('ride.tip_already_sent_detail', { ns: 'rider', amount: '100 TriciCoin' }));
  expect(queryAllButtons(/./)).toHaveLength(0);
  expect(answers).toBe(2);
});
