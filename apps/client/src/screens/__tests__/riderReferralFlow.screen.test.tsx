import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import {
  flush, getButton, getByText, getField, isDisabled, press, queryAllButtons,
  renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import ReferralScreen from '../../../app/profile/referral';

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const codePath = '/rest/v1/rpc/get_or_create_referral_code';
const applyPath = '/rest/v1/rpc/apply_referral_code';
const rowsPath = '/rest/v1/referrals';
const myCode = 'PRUEBA12';
const friendCode = 'AMIGOS34';
const incoming = {
  id: '22222222-2222-4222-8222-222222222222', referee_id: rider.id,
  referrer_id: '33333333-3333-4333-8333-333333333333', code: friendCode, status: 'pending',
};
const history = ['pending', 'rewarded', 'invalidated'].map((status, index) => ({
  id: `abc0000${index}-0000-4000-8000-000000000000`, code: myCode, referrer_id: rider.id,
  referee_id: `ddd0000${index}-0000-4000-8000-000000000000`, status, bonus_amount: 410 + index,
  created_at: `2026-12-0${3 - index}T12:00:00Z`,
}));
const send = tr('profile.referral_apply');
const placeholder = tr('profile.referral_enter_code');
const accepted = tr('profile.referral_already_applied');
const failed = () => json({ message: 'Servicio temporalmente no disponible' }, { status: 503 });
let backend: FakeSupabase;
let applied: boolean;
let invitations: typeof history;

function serveAmounts(bonus: number, welcome: number) {
  backend.onPath('/rest/v1/platform_config', req => {
    const key = new URLSearchParams(req.path.split('?')[1]).get('key');
    if (key === 'eq.referral_bonus_cup') return restRowsResponse(req, [{ value: bonus }]);
    if (key === 'eq.referral_welcome_bonus_cup') return restRowsResponse(req, [{ value: welcome }]);
    return json([]);
  });
}

beforeEach(() => {
  applied = false;
  invitations = [];
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath(codePath, () => json(myCode));
  serveAmounts(750, 125);
  backend.onPath(rowsPath, req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    if (query.get('referrer_id') === `eq.${rider.id}`) return restRowsResponse(req, invitations);
    if (query.get('referee_id') === `eq.${rider.id}`) return restRowsResponse(req, applied ? [{ id: incoming.id }] : []);
    if (query.get('id') === `eq.${incoming.id}` && applied) return restRowsResponse(req, [incoming]);
    return json({ message: 'Unknown referral query' }, { status: 400 });
  });
});

async function open() {
  await renderScreen(ReferralScreen);
  await waitFor(() => getByText(myCode));
}

async function refresh() {
  await act(async () => { refocusScreens(); });
  await flush();
}

function applications() {
  return backend.requests.filter(req => req.method === 'POST' && req.path === applyPath).map(req => req.body);
}

it('loads the personal code, configured bonuses and invitation history independently of the incoming code', async () => {
  await open();
  expect(screenText()).toContain(tr('profile.referral_empty'));
  expect(screenText()).toContain(tr('profile.referral_share_help', { bonus: '750 TriciCoin' }));
  expect(screenText()).toContain(tr('profile.referral_welcome_bonus_note_rider', { bonus: '125 TriciCoin' }));

  invitations = history;
  applied = true;
  await refresh();
  expect(screenText()).toContain(accepted);
  expect(queryAllButtons(send)).toHaveLength(0);
  expect(screenText()).not.toContain(tr('profile.referral_empty'));
  expect(screenText()).toContain(tr('profile.referral_history'));
  for (const row of history) {
    const item = tr('profile.referral_item', { id: row.id.slice(0, 8) });
    const amount = tr('profile.referral_bonus', { amount: `${row.bonus_amount} TriciCoin` });
    const status = tr(`profile.referral_status_${row.status}`);
    const text = screenText().split(item)[1]?.split(tr('profile.referral_item', { id: '' }))[0];
    expect(text).toContain(amount);
    expect(text).toContain(status);
  }
  expect(applications()).toHaveLength(0);
});

it('recovers the personal code and history after a failed load and manual retry', async () => {
  invitations = history;
  backend.onPath(codePath, failed);
  await renderScreen(ReferralScreen);
  const retry = await waitFor(() => getButton(tr('retry')));
  expect(screenText()).not.toContain(tr('profile.referral_empty'));
  backend.onPath(codePath, () => json(myCode));
  await press(retry);
  await waitFor(() => getByText(myCode));
  expect(screenText()).toContain(tr('profile.referral_history'));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  expect(applications()).toHaveLength(0);
});

it('clears the failed-load message once a focus refresh reads the code (TG-192)', async () => {
  invitations = history;
  backend.onPath(codePath, failed);
  await renderScreen(ReferralScreen);
  await waitFor(() => getButton(tr('retry')));
  backend.onPath(codePath, () => json(myCode));
  await refresh();
  await waitFor(() => getByText(myCode));
  expect(screenText()).toContain(tr('profile.referral_history'));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});

it('ignores a slow failed read that answers after a newer successful one (TG-192)', async () => {
  await open();
  let answerLate!: () => void;
  const late = new Promise<Response>(resolve => { answerLate = () => resolve(failed()); });
  backend.onPath(codePath, () => late);
  await refresh();
  backend.onPath(codePath, () => json(myCode));
  await refresh();
  await act(async () => { answerLate(); });
  await flush();
  expect(screenText()).toContain(myCode);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});

it('ignores a slow successful read that answers after a newer failed one (TG-192)', async () => {
  await open();
  let answerLate!: () => void;
  const late = new Promise<Response>(resolve => { answerLate = () => resolve(json(myCode)); });
  backend.onPath(codePath, () => late);
  await refresh();
  backend.onPath(codePath, failed);
  await refresh();
  await waitFor(() => getButton(tr('retry')));
  await act(async () => { answerLate(); });
  await flush();
  expect(queryAllButtons(tr('retry'))).toHaveLength(1);
});

it.each([
  ['P0001', 'code_invalid', 'NOCODE01'],
  ['P0002', 'own_code', myCode],
  ['P0003', 'already_used', friendCode],
  ['P0004', 'phone_required', friendCode],
])('explains refusal %s without claiming success', async (code, message, input) => {
  backend.onPath(applyPath, () => json({ code, message: 'Rejected' }, { status: 400 }));
  await open();
  await typeInto(getField(placeholder), input);
  await press(getButton(send));
  expect(applications()).toEqual([{ p_code: input }]);
  expect(Toast.show).toHaveBeenCalledTimes(1);
  expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
    type: 'error', text2: tr(`profile.referral_error_${message}`),
  }));
  expect(screenText()).not.toContain(accepted);
});

it('lets the rider correct an invalid code and sends the corrected one once while pending', async () => {
  backend.onPath(applyPath, () => json({ code: 'P0001', message: 'Rejected' }, { status: 400 }));
  await open();
  await typeInto(getField(placeholder), 'NOCODE01');
  await press(getButton(send));
  expect(getField(placeholder).value).toBe('NOCODE01');
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  backend.onPath(applyPath, () => pending);
  await typeInto(getField(placeholder), '  amigos34  ');
  await press(getButton(send));
  expect(isDisabled(getButton(send))).toBe(true);
  await press(getButton(send));
  expect(screenText()).not.toContain(accepted);
  expect(Toast.show).toHaveBeenCalledTimes(1);

  applied = true;
  await act(async () => finish(json(incoming.id)));
  await waitFor(() => getByText(accepted));
  await refresh();
  expect(screenText()).toContain(accepted);
  expect(queryAllButtons(send)).toHaveLength(0);
  expect(applications()).toEqual([{ p_code: 'NOCODE01' }, { p_code: friendCode }]);
  expect(Toast.show).toHaveBeenCalledTimes(2);
  expect(vi.mocked(Toast.show).mock.calls.at(-1)?.[0]).toMatchObject({
    type: 'success', text1: tr('profile.referral_success_title'), text2: tr('profile.referral_success_message'),
  });
});
