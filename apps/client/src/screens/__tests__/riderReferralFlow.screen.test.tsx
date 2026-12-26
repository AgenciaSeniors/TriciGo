import { act, createElement } from 'react';
import { Keyboard, Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { i18n } from '@tricigo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

// The list's pull-to-refresh control, as the screen last rendered it.
const pull = vi.hoisted(() => ({ props: null as null | { refreshing: boolean; onRefresh: () => Promise<void> } }));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  function FlatList(props: import('react-native').FlatListProps<unknown>) {
    pull.props = (props.refreshControl as { props: typeof pull.props } | null | undefined)?.props ?? null;
    return createElement(rn.FlatList, props);
  }
  return { ...rn, FlatList };
});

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
let statusFails: boolean;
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
  statusFails = false;
  invitations = [];
  useAuthStore.getState().setUser(rider);
  backend = installFakeSupabase();
  backend.onPath(codePath, () => json(myCode));
  serveAmounts(750, 125);
  backend.onPath(rowsPath, req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    if (query.get('referrer_id') === `eq.${rider.id}`) return restRowsResponse(req, invitations);
    if (query.get('referee_id') === `eq.${rider.id}`) {
      return statusFails ? failed() : restRowsResponse(req, applied ? [{ id: incoming.id }] : []);
    }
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

it('only offers Apply after a successful negative status read (TG-193)', async () => {
  statusFails = true;
  await open();
  expect(queryAllButtons(send)).toHaveLength(0);
  expect(screenText()).not.toContain(accepted);
  statusFails = false;
  await refresh();
  expect(getButton(send)).toBeDefined();
  statusFails = true;
  await refresh();
  expect(queryAllButtons(send)).toHaveLength(0);
});

it('keeps a successful application across a failed status read and later focus reads (TG-193)', async () => {
  await open();
  backend.onPath(applyPath, () => { applied = true; statusFails = true; return json(incoming.id); });
  await typeInto(getField(placeholder), friendCode);
  await press(getButton(send));
  expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  expect(screenText()).toContain(accepted);
  expect(queryAllButtons(send)).toHaveLength(0);
  statusFails = false;
  await refresh();
  expect(screenText()).toContain(accepted);
  applied = false;
  await refresh();
  expect(screenText()).toContain(accepted);
  expect(queryAllButtons(send)).toHaveLength(0);
});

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

function held(): { promise: Promise<Response>; answer: (response: Response) => void } {
  let answer!: (response: Response) => void;
  const promise = new Promise<Response>(resolve => { answer = resolve; });
  return { promise, answer };
}

async function pullToRefresh(): Promise<{ done: Promise<void> }> {
  let done!: Promise<void>;
  await act(async () => { done = pull.props!.onRefresh(); });
  await flush();
  return { done };
}

it('keeps pull-to-refresh spinning until a newer focus read finishes, whatever the pull answers (TG-192)', async () => {
  await open();
  const pulled = held();
  backend.onPath(codePath, () => pulled.promise);
  const { done: pullDone } = await pullToRefresh();
  expect(pull.props?.refreshing).toBe(true);
  const focused = held();
  backend.onPath(codePath, () => focused.promise);
  await refresh();
  await act(async () => { pulled.answer(failed()); await pullDone; });
  await flush();
  expect(pull.props?.refreshing).toBe(true);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  await act(async () => { focused.answer(json('NUEVO002')); });
  await waitFor(() => getByText('NUEVO002'));
  expect(pull.props?.refreshing).toBe(false);
});

it('stops pull-to-refresh when a newer focus read finishes first, and an older pull answer changes nothing (TG-192)', async () => {
  await open();
  const pulled = held();
  backend.onPath(codePath, () => pulled.promise);
  const { done: pullDone } = await pullToRefresh();
  backend.onPath(codePath, () => json('NUEVO002'));
  await refresh();
  await waitFor(() => getByText('NUEVO002'));
  expect(pull.props?.refreshing).toBe(false);
  await act(async () => { pulled.answer(json('VIEJO001')); await pullDone; });
  await flush();
  expect(screenText()).toContain('NUEVO002');
  expect(screenText()).not.toContain('VIEJO001');
  expect(pull.props?.refreshing).toBe(false);
});

it('stops pull-to-refresh once the screen recovers from an error, and a late pull failure leaves it recovered (TG-192)', async () => {
  await open();
  const pulled = held();
  backend.onPath(codePath, () => pulled.promise);
  const { done: pullDone } = await pullToRefresh();
  backend.onPath(codePath, failed);
  await refresh();
  await waitFor(() => getButton(tr('retry')));
  backend.onPath(codePath, () => json('RECUPERA'));
  await refresh();
  await waitFor(() => getByText('RECUPERA'));
  expect(pull.props?.refreshing).toBe(false);
  await act(async () => { pulled.answer(failed()); await pullDone; });
  await flush();
  expect(screenText()).toContain('RECUPERA');
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  expect(pull.props?.refreshing).toBe(false);
});

it('keeps loading while a newer read is pending, even if the first load answers (TG-192)', async () => {
  const first = held();
  backend.onPath(codePath, () => first.promise);
  await renderScreen(ReferralScreen);
  await flush();
  const focused = held();
  backend.onPath(codePath, () => focused.promise);
  await refresh();
  await act(async () => { first.answer(json(myCode)); });
  await flush();
  expect(screenText()).not.toContain(myCode);
  expect(screenText()).not.toContain(tr('profile.referral_empty'));
  await act(async () => { focused.answer(json('NUEVO002')); });
  await waitFor(() => getByText('NUEVO002'));
  expect(screenText()).toContain(tr('profile.referral_empty'));
});

it('does not bring back Apply code when a read started before applying answers late (TG-192)', async () => {
  await open();
  const older = held();
  backend.onPath(codePath, () => older.promise);
  await refresh();
  backend.onPath(codePath, () => json(myCode));
  backend.onPath(applyPath, () => { applied = true; return json(incoming.id); });
  await typeInto(getField(placeholder), friendCode);
  await press(getButton(send));
  await waitFor(() => getByText(accepted));
  await act(async () => { older.answer(json(myCode)); });
  await flush();
  expect(screenText()).toContain(accepted);
  expect(queryAllButtons(send)).toHaveLength(0);
  expect(applications()).toEqual([{ p_code: friendCode }]);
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

it('closes the keyboard with the tap that sends the code, so a rejection is not read behind it', async () => {
  backend.onPath(applyPath, () => json({ code: 'P0001', message: 'Rejected' }, { status: 400 }));
  const dismiss = vi.spyOn(Keyboard, 'dismiss');
  await renderScreen(ReferralScreen);
  await typeInto(getField(placeholder), 'NOCODE01');
  expect(dismiss).not.toHaveBeenCalled();
  await press(getButton(send));
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect((getField(placeholder) as HTMLInputElement).value).toBe('NOCODE01');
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

// TG-191: the invitation belongs to the latest confirmed settings, not to history.
describe('TG-191 rider offers', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.mocked(Clipboard.setStringAsync).mockReset();
    await act(async () => { await i18n.changeLanguage('es'); });
  });

  const hint = (amount: number) => tr('profile.referral_share_help', { bonus: amount + ' TriciCoin' });
  const welcome = (amount: number) => tr('profile.referral_welcome_bonus_note_rider', { bonus: amount + ' TriciCoin' });
  const config = '/rest/v1/platform_config';
  const mockShare = () => vi.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction });

  it('clears both offers, retains history and recovers on a later positive read', async () => {
    await open();
    expect(screenText()).toContain(hint(750));
    invitations = history;
    serveAmounts(0, 125);
    await refresh();
    expect(screenText()).not.toContain(hint(750));
    expect(screenText()).not.toContain(welcome(125));
    expect(screenText()).toContain(tr('profile.referral_bonus', { amount: '410 TriciCoin' }));
    serveAmounts(650, 0);
    await refresh();
    expect(screenText()).toContain(hint(650));
    expect(screenText()).not.toContain(welcome(125));
    serveAmounts(600, 90);
    await refresh();
    expect(screenText()).toContain(welcome(90));
  });

  it.each(['0', ' ', '125x', '-1', '1.5', '1e3', '2147483648', 'NaN'])(
    'does not promise an amount for base %j', async value => {
      backend.onPath(config, req => restRowsResponse(req, [{ value }]));
      await open();
      expect(screenText()).not.toMatch(/TriciCoin/);
      expect(getButton(send)).toBeDefined();
    },
  );

  it('distinguishes a failed read from a missing setting', async () => {
    backend.onPath(config, failed);
    await open();
    expect(screenText()).not.toContain(hint(500));
    backend.onPath(config, req => restRowsResponse(req, []));
    await refresh();
    expect(screenText()).toContain(hint(500));
  });

  it('keeps the new base alone if the welcome setting fails', async () => {
    await open();
    backend.onPath(config, req => req.path.includes('welcome') ? failed() : restRowsResponse(req, [{ value: 650 }]));
    await refresh();
    expect(screenText()).toContain(hint(650));
    expect(screenText()).not.toContain(welcome(125));
  });

  it('drops the old amounts immediately and ignores an older pull that resolves last', async () => {
    await open();
    const late = held();
    backend.onPath(config, () => late.promise.then(() => json({ value: 825 })));
    const { done } = await pullToRefresh();
    expect(screenText()).not.toContain(hint(750));
    expect(screenText()).not.toContain(welcome(125));
    serveAmounts(0, 0);
    await refresh();
    await act(async () => { late.answer(json(null)); await done; });
    expect(screenText()).not.toMatch(/TriciCoin/);
  });

  it.each(['es', 'en', 'pt'])('uses a neutral invitation and confirmation in %s when disabled', async lng => {
    await i18n.changeLanguage(lng);
    const label = (key: string) => String(i18n.t('profile.' + key, { ns: 'common', lng, code: myCode }));
    const share = mockShare();
    serveAmounts(0, 0);
    backend.onPath(applyPath, () => { applied = true; return json(incoming.id); });
    await open();
    expect(screenText()).not.toContain('500 TriciCoin');
    await press(getButton(label('referral_share')));
    const message = label('referral_share_neutral_rider');
    expect(message).toContain('https://tricigo.com/refer/' + myCode);
    expect(share).toHaveBeenCalledWith({ message });
    expect(Toast.show).not.toHaveBeenCalled();
    await typeInto(getField(label('referral_enter_code')), friendCode);
    await press(getButton(label('referral_apply')));
    expect(applications()).toEqual([{ p_code: friendCode }]);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      type: 'success', text2: label('referral_accepted_neutral_rider'),
    }));
  });

  it('does not advertise the welcome amount after a failed eligibility check or an earlier referral', async () => {
    const share = mockShare();
    statusFails = true;
    await open();
    await press(getButton(tr('profile.referral_share')));
    statusFails = false;
    applied = true;
    await refresh();
    await press(getButton(tr('profile.referral_share')));
    expect(share).toHaveBeenCalledTimes(2);
    for (const [payload] of share.mock.calls) {
      expect(payload.message).toBe(tr('profile.referral_share_neutral_rider', { code: myCode }));
    }
    expect(screenText()).toContain(hint(750));
  });

  it('keeps the positive invitation for a confirmed offer', async () => {
    const share = mockShare();
    await open();
    await press(getButton(tr('profile.referral_share')));
    expect(share).toHaveBeenCalledWith({ message: tr('profile.referral_share_message', { code: myCode }) });
  });

  it('does not reuse a promise after a refresh while applying', async () => {
    const pending = held();
    backend.onPath(applyPath, () => pending.promise);
    await open();
    await typeInto(getField(placeholder), friendCode);
    await press(getButton(send));
    serveAmounts(0, 0);
    await refresh();
    applied = true;
    await act(async () => { pending.answer(json(incoming.id)); });
    await waitFor(() => getByText(accepted));
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      type: 'success', text2: tr('profile.referral_accepted_neutral_rider'),
    }));
  });

  it.each(['copy', 'share', 'apply'])('suppresses a late %s result after switching riders', async action => {
    const pending = held();
    const copy = vi.mocked(Clipboard.setStringAsync).mockImplementationOnce(async () => {
      await pending.promise;
      return true;
    });
    const share = vi.spyOn(Share, 'share').mockImplementation(async () => {
      await pending.promise;
      return { action: Share.sharedAction };
    });
    backend.onPath(applyPath, () => pending.promise);
    await open();
    if (action === 'copy') {
      await press(getByText(myCode));
      expect(copy).toHaveBeenCalledWith(myCode);
    } else if (action === 'share') {
      await press(getButton(tr('profile.referral_share')));
      expect(share).toHaveBeenCalledTimes(1);
    } else {
      await typeInto(getField(placeholder), friendCode);
      await press(getButton(send));
      expect(applications()).toHaveLength(1);
    }
    backend.onPath(codePath, () => json('OTRO1234'));
    backend.onPath(rowsPath, req => restRowsResponse(req, []));
    serveAmounts(0, 0);
    await act(async () => {
      useAuthStore.getState().setUser({ ...rider, id: '44444444-4444-4444-8444-444444444444' });
    });
    await waitFor(() => getByText('OTRO1234'));
    await act(async () => { pending.answer(json(incoming.id)); });
    await flush();
    expect(Toast.show).not.toHaveBeenCalled();
    expect(screenText()).not.toContain(myCode);
    expect(screenText()).not.toContain(accepted);
    expect(screenText()).not.toContain(hint(750));
  });

  it('keeps the code available while a numeric welcome setting is unavailable', async () => {
    const share = mockShare();
    backend.onPath(config, req => restRowsResponse(req, [{ value: req.path.includes('welcome') ? '80x' : '750' }]));
    await open();
    expect(screenText()).toContain(hint(750));
    expect(screenText()).not.toContain(welcome(80));
    await press(getButton(tr('profile.referral_share')));
    expect(share).toHaveBeenCalledWith({ message: tr('profile.referral_share_neutral_rider', { code: myCode }) });
  });
});
