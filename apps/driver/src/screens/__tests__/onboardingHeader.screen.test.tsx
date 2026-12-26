// The header of the driver sign-up (app/onboarding/_layout.tsx) on iOS 26 and later (TG-476): the system
// draws a glass capsule around what goes in the header, and the language button already has its own. The
// capsule itself is the system's: here is only what the app asks for.

import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Item = { type: string; element: ReactNode; hidesSharedBackground?: boolean };
type Options = { headerRight: () => ReactNode; unstable_headerRightItems: () => unknown[] };
const header = vi.hoisted(() => ({ options: null as null | Options, screens: {} as Record<string, Options> }));
vi.mock('expo-router', async (importOriginal) => {
  const Stack = ({ screenOptions, children }: { screenOptions: Options; children: ReactNode }) => {
    header.options = screenOptions;
    for (const screen of Children.toArray(children) as ReactElement<{ name: string; options: Options }>[]) header.screens[screen.props.name] = screen.props.options;
    return null;
  };
  Stack.Screen = () => null;
  return { ...(await importOriginal<object>()), Stack };
});
const assistant = vi.hoisted(() => ({ entry: null as null | { character: 'rafa' } }));
vi.mock('@/hooks/useAssistant', () => ({ useAssistantEntry: () => assistant.entry }));

import OnboardingLayout from '../../../app/onboarding/_layout';
import { AssistantHeaderButton } from '@/components/assistant/AssistantEntry';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

it('has the language button without the capsule of iOS, and the same button on Android', async () => {
  await renderScreen(OnboardingLayout);
  const items = header.options!.unstable_headerRightItems() as Item[];
  expect(items.map((item) => [item.type, item.hidesSharedBackground])).toEqual([['custom', true]]);
  for (const button of [items[0]!.element, header.options!.headerRight()]) {
    expect(isValidElement(button) && button.type).toBe(LanguageSwitcher);
  }
});

it('with La Piquera open its button is beside the language, on iOS too (TG-38)', async () => {
  assistant.entry = { character: 'rafa' };
  await renderScreen(OnboardingLayout);
  const [item, ...others] = header.options!.unstable_headerRightItems() as Item[];
  expect(others).toEqual([]);
  expect(item!.hidesSharedBackground).toBe(true);
  for (const element of [item!.element, header.options!.headerRight()]) {
    const { children } = (element as ReactElement<{ children: ReactElement[] }>).props;
    expect(children.map((child) => child.type)).toEqual([AssistantHeaderButton, LanguageSwitcher]);
  }
});

it('the waiting screen has its own card to La Piquera, so its header only has the language, on iOS too', async () => {
  assistant.entry = { character: 'rafa' };
  await renderScreen(OnboardingLayout);
  const { headerRight, unstable_headerRightItems: items } = header.screens.pending!;
  expect(items()).toMatchObject([{ type: 'custom', hidesSharedBackground: true }]);
  for (const button of [(items()[0] as Item).element, headerRight()]) expect(isValidElement(button) && button.type).toBe(LanguageSwitcher);
});
