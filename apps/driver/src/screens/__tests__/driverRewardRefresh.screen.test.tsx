import { act } from 'react';
import { expect, it } from 'vitest';
import { flush, getButton, isDisabled, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import DriverReferralScreen from '../../../app/profile/referral';

const keys = ['referral_bonus_cup', 'referral_bonus_driver_cup', 'referral_welcome_bonus_cup', 'referral_welcome_bonus_driver_cup'];
const cases = [
  ['new positive amounts', [810, 990, 160, 0], [810, 990, 160]],
  ['failed driver reward', [810, null, 160, 0], [810]],
  ['failed general welcome', [810, 990, null, 0], [810, 990]],
  ['failed driver welcome', [810, 990, 160, null], [810, 990]],
  ['disabled invitations suppress welcome', [0, '0', 160, 325], []],
  ['malformed amount', ['810x', 0, 160, 0], []],
  ['ticket pair zero and zero', [0, 0, 125, 0], []],
  ['ticket pair zero and 950', [0, 950, 0, 0], [950]],
  ['ticket override with zero', [720, 0, 0, 325], [720, 325]],
  ['ticket override with 125', [720, 0, 125, 325], [720, 325]],
  ['all off', [0, 0, 0, 0], []],
  ['driver inherits the new base', [810, 0, 160, 0], [810, 160]],
  ['welcome turned off', [810, 990, 0, 0], [810, 990]],
  ['driver welcome overrides general', [810, 990, 160, 325], [810, 990, 325]],
  ['driver invitation only', [0, 990, 0, 0], [990]],
  ['general base unavailable', [null, 990, 160, 0], [990, 160]],
] as const;

for (const [name, next, amounts] of cases) {
  it(name, async () => {
    const driver = { id: '11111111-1111-4111-8111-111111111195', role: 'driver' };
    const backend = installFakeSupabase();
    await backend.signIn(driver);
    useAuthStore.setState({ user: driver as User });
    let refreshed = false;
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json(refreshed ? 'SECOND' : 'FIRST'));
    backend.onPath('/rest/v1/referrals', () => json([]));
    backend.onPath('/rest/v1/platform_config', req => {
      const key = new URLSearchParams(req.path.split('?')[1]).get('key')?.replace(/^eq\./, '');
      const i = keys.indexOf(key ?? '');
      const value = (refreshed ? next : [720, 950, 125, 0])[i];
      if (value === null) return json({ message: 'Unavailable' }, { status: 503 });
      return restRowsResponse(req, i === -1 ? [] : [{ key, value }]);
    });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain('FIRST');
    for (const n of [720, 950, 125]) expect(screenText()).toContain(n + ' TriciCoin');
    refreshed = true;
    await act(async () => { refocusScreens(); });
    await flush();
    expect(screenText()).toContain('SECOND');
    expect(isDisabled(getButton(tr('profile.referral_share', { ns: 'common' })))).toBe(false);
    const visible = [500, 720, 950, 125, 810, 990, 160, 325]
      .filter(n => screenText().includes(n + ' TriciCoin'));
    expect(visible).toEqual(amounts);
    if (name === 'all off') {
      refreshed = false;
      await act(async () => { refocusScreens(); });
      await flush();
      for (const n of [720, 950, 125]) expect(screenText()).toContain(n + ' TriciCoin');
    }
  });
}

it('never restores the previous offer when an older read finishes last', async () => {
  const driver = { id: '11111111-1111-4111-8111-111111111195', role: 'driver' };
  const backend = installFakeSupabase();
  await backend.signIn(driver);
  useAuthStore.setState({ user: driver as User });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  let old = true;
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json(old ? 'OLD' : 'LATEST'));
  backend.onPath('/rest/v1/referrals', () => json([]));
  backend.onPath('/rest/v1/platform_config', async req => {
    const key = new URLSearchParams(req.path.split('?')[1]).get('key')?.replace(/^eq\./, '');
    const first = old;
    if (first) await held;
    return restRowsResponse(req, [{ key, value: key === keys[0] ? (first ? 720 : 810) : 0 }]);
  });
  await renderScreen(DriverReferralScreen);
  expect(screenText()).not.toContain('500 TriciCoin');
  old = false;
  await act(async () => { refocusScreens(); });
  await flush();
  expect(screenText()).toContain('810 TriciCoin');
  await act(async () => { finish(); });
  await flush();
  expect(screenText()).toContain('LATEST');
  expect(screenText()).not.toContain('720 TriciCoin');
  expect(screenText()).toContain('810 TriciCoin');
});
