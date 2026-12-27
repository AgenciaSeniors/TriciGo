// ============================================================
// Driver onboarding, last step: the link that opens the terms is not part of the
// box that accepts them. Inside it, a screen reader read the two as one piece and
// never reached the link, and a tap on it could change the answer.
// ============================================================

import { beforeEach, expect, it } from 'vitest';
import { press, renderScreen } from '@tricigo/screen-test/dom';
import { router } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import ReviewScreen from '../../../app/onboarding/review';

const driver = (key: string) => tr(key, { ns: 'driver' });
const box = () => document.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${driver('onboarding.accept_terms')}"]`)!;
const link = () => Array.from(document.querySelectorAll<HTMLElement>('[role="link"], a')).find((el) => el.textContent === driver('onboarding.read_terms'))!;
const accepted = () => box().querySelector('[data-icon="Ionicons:checkbox"]') !== null;

beforeEach(() => {
  useOnboardingStore.getState().reset();
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez', phone: null } as never);
});

it('the link opens the terms from outside the box, and does not accept them', async () => {
  await renderScreen(ReviewScreen);
  expect(box().contains(link())).toBe(false);
  expect(accepted()).toBe(false);

  await press(link());
  expect(router.push).toHaveBeenCalledWith('/profile/terms');
  expect(accepted()).toBe(false);

  await press(box());
  expect(accepted()).toBe(true);
  expect(router.push).toHaveBeenCalledTimes(1);

  await press(link());
  expect(accepted()).toBe(true);
});
