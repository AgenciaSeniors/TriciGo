// What the web says when the server refuses a tip (00818): never the English of the database.
import { expect, it, vi } from 'vitest';
import { press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { TipFlow } from '@/components/TipFlow';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: React.ReactNode }) => <a href={href}>{children}</a> }));

const ANA = '11111111-1111-4111-8111-111111111111';
const RIDE = '44444444-4444-4444-8444-444444444444';

it.each([
  ['there is no balance for it', { message: 'Insufficient balance for tip' }, 0],
  ['the ride already has one', { message: 'Este viaje ya tiene tu propina de 100 TriciCoin. No te cobramos otra.', details: 'tip_already_sent', hint: '100' }, 100],
])('a tip refused because %s', async (_why, refusal, onRide) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const backend = installFakeSupabase();
  await backend.signIn({ id: ANA });
  let calls = 0;
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ id: RIDE, tip_amount: calls ? onRide : 0 }]));
  backend.onPath('/rest/v1/rpc/add_tip', () => {
    calls += 1;
    return json({ code: 'P0001', details: null, hint: null, ...refusal }, { status: 400 });
  });
  await renderScreen(TipFlow, { rideId: RIDE, userId: ANA, fareCup: 1000 });
  const before = screenText();
  await press(queryAllButtons(/%/)[0]!);
  await waitFor(() => expect(screenText()).not.toBe(before));
  await waitFor(() => expect(queryAllButtons(/%/).every((button) => !(button as HTMLButtonElement).disabled)).toBe(true));
  expect(calls).toBe(1);
  expect(screenText()).toMatch(/saldo|ya tiene tu propina[^]*100 TriciCoin/);
  expect(screenText()).not.toMatch(/[Ii]nsufficient|add_tip/);
});
