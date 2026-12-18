import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, isDisabled, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import DriverReferralScreen from '../../../app/profile/referral';

const driver = { id: '11111111-1111-4111-8111-111111111111', role: 'driver' } as const;
const codePath = '/rest/v1/rpc/get_or_create_referral_code';
const code = 'TESTDRVR';
const label = (key: string, amounts: Record<string, string> = {}) =>
  tr(`profile.referral_${key}`, { ns: 'common', ...amounts });

interface Scenario {
  base?: number;
  driverReward?: number;
  welcome?: number;
  driverWelcome?: number;
  applied?: boolean;
}

async function fixture({ base = 720, driverReward = 0, welcome = 0, driverWelcome = 0, applied = false }: Scenario) {
  const amounts: Record<string, number> = {
    referral_bonus_cup: base,
    referral_bonus_driver_cup: driverReward,
    referral_welcome_bonus_cup: welcome,
    referral_welcome_bonus_driver_cup: driverWelcome,
  };
  const backend = installFakeSupabase();
  await backend.signIn(driver);
  backend.onPath(codePath, () => json(code));
  backend.onPath('/rest/v1/platform_config', req => {
    const key = new URLSearchParams(req.path.split('?')[1]).get('key')?.replace(/^eq\./, '');
    return restRowsResponse(req, Object.entries(amounts)
      .filter(([name]) => !key || name === key)
      .map(([name, value]) => ({ key: name, value })));
  });
  backend.onPath('/rest/v1/referrals', req => {
    const params = new URLSearchParams(req.path.split('?')[1]);
    return restRowsResponse(req, applied && params.get('referee_id') === `eq.${driver.id}` ? [{ id: 'prior' }] : []);
  });
  return backend;
}

beforeEach(() => {
  useAuthStore.setState({ user: driver as User });
});

describe('driver referrals', () => {
  it('keeps the two invitation rewards distinct and shows the code', async () => {
    await fixture({ driverReward: 950 });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain(code);
    expect(isDisabled(getButton(label('share')))).toBe(false);
    expect(screenText()).toContain(label('share_help_driver', {
      bonusDriver: '950 TriciCoin', bonus: '720 TriciCoin',
    }));
  });

  it('shows one reward for both roles when the driver reward inherits the base', async () => {
    await fixture({ driverReward: 0 });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain(label('share_help', { bonus: '720 TriciCoin' }));
    expect(screenText()).toContain(label('empty'));
  });

  it('shows the base welcome amount when the driver welcome amount is zero', async () => {
    await fixture({ welcome: 125 });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain(label('welcome_bonus_note_driver', { bonus: '125 TriciCoin' }));
  });

  it('omits a disabled welcome bonus and waits for a code before enabling Apply', async () => {
    await fixture({});
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain(code);
    expect(screenText()).not.toContain(label('welcome_bonus_note_driver', { bonus: '0 TriciCoin' }));
    expect(isDisabled(getButton(label('apply')))).toBe(true);
  });

  it('shows the applied state instead of offering another welcome bonus', async () => {
    await fixture({ applied: true, welcome: 125 });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain(label('already_applied'));
    expect(screenText()).not.toContain(label('apply'));
    expect(screenText()).not.toContain(label('welcome_bonus_note_driver', { bonus: '125 TriciCoin' }));
  });
});
