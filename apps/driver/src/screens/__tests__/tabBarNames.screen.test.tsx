// The names of the tabs, seen in the emulator (TG-12): at 130 % they read «Gananc…» and «Mis viaj…»,
// and the closed ones were grey on black, at 3.87:1.
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { contrast, parseColor } from './support/nativewindColors';
import TabLayout from '../../../app/(tabs)/_layout';

const tabs = vi.hoisted(() => ({ options: {} as Record<string, unknown> }));
vi.mock('expo-router', async (importOriginal) => {
  const Tabs = Object.assign(({ screenOptions, children }: { screenOptions: Record<string, unknown>; children?: ReactNode }) => {
    tabs.options = screenOptions;
    return children ?? null;
  }, { Screen: () => null });
  return { ...(await importOriginal<Record<string, unknown>>()), Tabs };
});

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

it('the names of the tabs read on the bar and do not grow out of their place', async () => {
  await renderScreen(TabLayout);
  const { tabBarAllowFontScaling, tabBarActiveTintColor, tabBarInactiveTintColor, tabBarStyle } = tabs.options;
  expect(tabBarAllowFontScaling).toBe(false);
  const bar = parseColor((tabBarStyle as { backgroundColor: string }).backgroundColor)!;
  for (const ink of [tabBarActiveTintColor, tabBarInactiveTintColor]) {
    expect(contrast(parseColor(ink as string)!, bar), String(ink)).toBeGreaterThanOrEqual(4.5);
  }
});
