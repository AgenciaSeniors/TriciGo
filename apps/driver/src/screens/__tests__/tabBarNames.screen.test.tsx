// The names of the tabs, seen in the emulator (TG-12): at 130 % they read «Gananc…» and «Mis viaj…»,
// and the closed ones were grey on black, at 3.87:1.
import { act, Children, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { i18n } from '@tricigo/i18n';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { contrast, parseColor } from './support/nativewindColors';
import TabLayout from '../../../app/(tabs)/_layout';

type Tab = { name: string; options: { title?: string; tabBarLabel?: string } };
const tabs = vi.hoisted(() => ({ options: {} as Record<string, unknown>, screens: [] as Tab[] }));
vi.mock('expo-router', async (importOriginal) => {
  const Tabs = Object.assign(({ screenOptions, children }: { screenOptions: Record<string, unknown>; children?: ReactNode }) => {
    tabs.options = screenOptions;
    tabs.screens = Children.toArray(children).filter(isValidElement).map((child) => child.props as Tab);
    return children ?? null;
  }, { Screen: () => null });
  return { ...(await importOriginal<Record<string, unknown>>()), Tabs };
});

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});
afterEach(() => act(async () => { await i18n.changeLanguage('es'); }));

it('the names of the tabs read on the bar and do not grow out of their place', async () => {
  await renderScreen(TabLayout);
  const { tabBarAllowFontScaling, tabBarActiveTintColor, tabBarInactiveTintColor, tabBarStyle } = tabs.options;
  expect(tabBarAllowFontScaling).toBe(false);
  const bar = parseColor((tabBarStyle as { backgroundColor: string }).backgroundColor)!;
  for (const ink of [tabBarActiveTintColor, tabBarInactiveTintColor]) {
    expect(contrast(parseColor(ink as string)!, bar), String(ink)).toBeGreaterThanOrEqual(4.5);
  }
});

// With five tabs a name has 72 points on a phone of 360: «Minhas viagens» needs 80 on Android and 86
// on an iPhone, so it was cut at any text size (TG-480). The page keeps its whole title.
it.each([
  ['es', 'Mis viajes', 'Mis viajes'],
  ['en', 'My trips', 'My trips'],
  ['pt', 'Viagens', 'Minhas viagens'],
])('in %s the trips tab reads «%s»', async (language, name, title) => {
  await act(async () => { await i18n.changeLanguage(language); });
  await renderScreen(TabLayout);
  const { options } = tabs.screens.find((tab) => tab.name === 'trips')!;
  expect(options.tabBarLabel ?? options.title).toBe(name);
  expect(options.title).toBe(title);
});
