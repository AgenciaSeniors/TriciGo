import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Alert, Keyboard, Share } from 'react-native';
import { flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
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
  it('retries the code on focus and enables sharing after a 503 (TG-196)', async () => {
    const backend = await fixture({});
    backend.onPath(codePath, () => json({ message: 'Unavailable' }, { status: 503 }));
    await renderScreen(DriverReferralScreen);
    expect(isDisabled(getButton(label('share')))).toBe(true);
    const reads = () => backend.requests.filter(req => req.path === codePath).length;
    const initial = reads();
    expect(initial).toBe(1);
    backend.onPath(codePath, () => json(code));
    await act(async () => { refocusScreens(); });
    await flush();
    expect(reads()).toBe(initial + 1);
    expect(screenText()).toContain(code);
    expect(isDisabled(getButton(label('share')))).toBe(false);
  });

  it('withholds Apply until focus recovers the status (TG-196)', async () => {
    const backend = await fixture({});
    backend.onPath('/rest/v1/referrals', req => req.path.includes('referee_id=')
      ? json({ message: 'Unavailable' }, { status: 503 }) : json([]));
    await renderScreen(DriverReferralScreen);
    expect(queryAllButtons(label('apply'))).toHaveLength(0);
    expect(screenText()).not.toContain(label('already_applied'));
    backend.onPath('/rest/v1/referrals', () => json([]));
    await act(async () => { refocusScreens(); });
    await flush();
    expect(getButton(label('apply'))).toBeDefined();
  });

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

  it('closes the keyboard with the tap that sends the code', async () => {
    const backend = await fixture({});
    backend.onPath('/rest/v1/rpc/apply_referral_code', () => json({ code: 'P0001', message: 'Rejected' }, { status: 400 }));
    const dismiss = vi.spyOn(Keyboard, 'dismiss');
    await renderScreen(DriverReferralScreen);
    const field = getField(label('enter_code'));
    await typeInto(field, 'NOCODE01');
    expect(dismiss).not.toHaveBeenCalled();
    await press(getButton(label('apply')));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect((field as HTMLInputElement).value).toBe('NOCODE01');
  });

  it('shows the applied state instead of offering another welcome bonus', async () => {
    await fixture({ applied: true, welcome: 125 });
    await renderScreen(DriverReferralScreen);
    expect(screenText()).toContain(label('already_applied'));
    expect(screenText()).not.toContain(label('apply'));
    expect(screenText()).not.toContain(label('welcome_bonus_note_driver', { bonus: '125 TriciCoin' }));
  });

  // Review of #2071: the shared message and the notice of a code promised a bonus with every amount at 0.
  describe('sharing and applying a code promise only what there is', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it.each<[string, Scenario, 'share_message' | 'share_neutral_rider']>([
      ['a welcome for riders and drivers', { welcome: 125 }, 'share_message'],
      ['no amount', { base: 0 }, 'share_neutral_rider'],
      ['only the reward of who invites', {}, 'share_neutral_rider'],
      ['a welcome for drivers only: who gets the code can be a rider', { driverWelcome: 325 }, 'share_neutral_rider'],
    ])('%s', async (_name, amounts, text) => {
      const share = vi.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
      await fixture(amounts);
      await renderScreen(DriverReferralScreen);
      await press(getButton(label('share')));
      expect(share).toHaveBeenCalledWith({ message: label(text, { code }) });
    });

    it.each<[string, Scenario, 'success_message' | 'accepted_neutral_rider']>([
      ['with a welcome', { welcome: 125 }, 'success_message'],
      ['with none', { base: 0 }, 'accepted_neutral_rider'],
    ])('a code applied %s', async (_name, amounts, text) => {
      const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const backend = await fixture(amounts);
      const id = '22222222-2222-4222-8222-222222222222';
      backend.onPath('/rest/v1/rpc/apply_referral_code', () => json(id));
      const referrals = '/rest/v1/referrals';
      await renderScreen(DriverReferralScreen);
      backend.onPath(referrals, req => restRowsResponse(req, [{ id, referee_id: driver.id }]));
      await typeInto(getField(label('enter_code')), 'AMIGO123');
      await press(getButton(label('apply')));
      await waitFor(() => expect(alert).toHaveBeenCalledWith(label('success_title'), label(text)));
    });

    // The notice waits for the mark (TG-457), and the amounts are read again meanwhile.
    it.each<[string, Scenario, 'success_message' | 'accepted_neutral_rider']>([
      ['go away: the bonus was promised with them', { welcome: 125 }, 'success_message'],
      ['appear: there was none to promise', {}, 'accepted_neutral_rider'],
    ])('keeps the notice of the moment the code was applied when the amounts %s', async (_name, amounts, text) => {
      const alert = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      const backend = await fixture(amounts);
      const id = '22222222-2222-4222-8222-222222222222';
      backend.onPath('/rest/v1/rpc/apply_referral_code', () => json(id));
      await renderScreen(DriverReferralScreen);
      backend.onPath('/rest/v1/referrals', req => restRowsResponse(req, [{ id, referee_id: driver.id }]));
      const after = amounts.welcome ? 0 : 125;
      backend.onPath('/rest/v1/platform_config', req => {
        const key = new URLSearchParams(req.path.split('?')[1]).get('key')?.replace(/^eq\./, '');
        return restRowsResponse(req, key ? [{ key, value: key === 'referral_bonus_cup' ? 720 : key === 'referral_welcome_bonus_cup' ? after : 0 }] : []);
      });
      await typeInto(getField(label('enter_code')), 'AMIGO123');
      await press(getButton(label('apply')));
      await waitFor(() => expect(alert).toHaveBeenCalled());
      expect(alert.mock.calls).toEqual([[label('success_title'), label(text)]]);
    });
  });
});
