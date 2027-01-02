import { beforeEach, describe, expect, it } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import PersonalInfoScreen from '../../../app/onboarding/personal-info';

const havana = { province: 'la_habana', municipality: 'playa' };
const matanzas = { province: 'matanzas', municipality: 'cardenas' };

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/referrals', () => json([]));
  useAuthStore.getState().setUser({
    id: '22222222-2222-4222-8222-222222222222',
    phone: '+12025550140',
    full_name: 'Test Driver',
    role: 'customer',
  } as User);
  useOnboardingStore.getState().reset();
  useOnboardingStore.getState().setPersonalInfo({
    ...havana,
    identity_number: '00010100000',
    address: 'Test Street',
  });
});

async function chooseProvince(from: string, to: string) {
  await press(getByText(from));
  await press(getByText(to));
}

describe('driver signup: province and municipality (TG-12)', () => {
  it('requires a fresh municipality and saves the new pair when the driver corrects it', async () => {
    const screen = await renderScreen(PersonalInfoScreen);
    expect(screenText()).toContain('Playa');
    await chooseProvince('La Habana', 'Matanzas');

    // A blank label can hide a stale value. Try to advance before choosing again.
    await press(getButton(tr('next')));
    expect(router.push).not.toHaveBeenCalled();
    expect(screenText()).toContain(tr('onboarding.error_municipality_required', { ns: 'driver' }));
    expect(useOnboardingStore.getState().personalInfo).toMatchObject(havana);

    await press(getByText(tr('onboarding.select_municipality', { ns: 'driver' })));
    expect(screenText()).not.toContain('Playa');
    await press(getByText('Cárdenas'));
    await press(getButton(tr('next')));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/onboarding/vehicle-info');
    expect(useOnboardingStore.getState().personalInfo).toMatchObject(matanzas);

    await screen.unmount();
    await renderScreen(PersonalInfoScreen);
    expect(screenText()).toContain('Matanzas');
    expect(screenText()).toContain('Cárdenas');
  });

  it('does not resurrect the old municipality after switching provinces twice', async () => {
    await renderScreen(PersonalInfoScreen);
    await chooseProvince('La Habana', 'Matanzas');
    await chooseProvince('Matanzas', 'La Habana');
    expect(screenText()).not.toContain('Playa');
    await press(getByText(tr('onboarding.select_municipality', { ns: 'driver' })));
    expect(screenText()).not.toContain('Cárdenas');
    await press(getByText('Regla'));
    await press(getButton(tr('next')));
    expect(router.push).toHaveBeenCalledWith('/onboarding/vehicle-info');
    expect(useOnboardingStore.getState().personalInfo).toMatchObject({
      province: 'la_habana', municipality: 'regla',
    });
  });
});
