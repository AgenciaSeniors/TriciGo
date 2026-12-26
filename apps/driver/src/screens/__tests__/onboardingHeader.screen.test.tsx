// The header of the driver sign-up (app/onboarding/_layout.tsx) on iOS 26 and later (TG-476): the system
// draws a glass capsule around what goes in the header, and the language button already has its own. The
// capsule itself is the system's: here is only what the app asks for.

import { isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Item = { type: string; element: ReactNode; hidesSharedBackground?: boolean };
const header = vi.hoisted(() => ({ options: null as null | { headerRight: () => ReactNode; unstable_headerRightItems: () => unknown[] } }));
vi.mock('expo-router', () => {
  const Stack = ({ screenOptions }: { screenOptions: typeof header.options }) => { header.options = screenOptions; return null; };
  Stack.Screen = () => null;
  return { Stack };
});

import OnboardingLayout from '../../../app/onboarding/_layout';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

it('has the language button without the capsule of iOS, and the same button on Android', async () => {
  await renderScreen(OnboardingLayout);
  const items = header.options!.unstable_headerRightItems() as Item[];
  expect(items.map((item) => [item.type, item.hidesSharedBackground])).toEqual([['custom', true]]);
  for (const button of [items[0]!.element, header.options!.headerRight()]) {
    expect(isValidElement(button) && button.type).toBe(LanguageSwitcher);
  }
});
