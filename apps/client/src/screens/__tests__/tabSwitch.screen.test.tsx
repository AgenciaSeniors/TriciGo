// Two taps on the tab bar, almost at once, could leave the second tab EMPTY: only the background,
// until the person changed tabs again (TG-13). On an iPhone 17 simulator it happened 8 times out
// of 40 with the fade between tabs, and 0 out of 40 without it. With the fade, the opacity of a
// screen follows an animation, and a second tap in the middle of it can leave the screen at 0.
//
// The tab bar is native, so what a test can hold is the option that asks for the fade.

import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import TabLayout from '../../../app/(tabs)/_layout';

type Options = Record<string, unknown>;
const tabs = vi.hoisted(() => ({
  screenOptions: undefined as undefined | ((props: { route: { name: string } }) => Options),
  screens: [] as { name: string; options: Options }[],
}));

vi.mock('expo-router', async (original) => {
  const { Children, isValidElement } = await import('react');
  function Tabs({ screenOptions, children }: { screenOptions: typeof tabs.screenOptions; children: ReactNode }) {
    tabs.screenOptions = screenOptions;
    tabs.screens = Children.toArray(children)
      .filter(isValidElement)
      .map((child) => child.props as { name: string; options: Options });
    return null;
  }
  return { ...(await original<object>()), Tabs: Object.assign(Tabs, { Screen: () => null }) };
});

describe('changing tabs in the rider app', () => {
  it('shows every tab at once, with no fade that a second tap can cut halfway', async () => {
    await renderScreen(TabLayout);
    expect(tabs.screens.map(({ name }) => name)).toEqual(['index', 'rides', 'wallet', 'profile']);
    for (const { name, options } of tabs.screens) {
      expect({ name, animation: { ...tabs.screenOptions!({ route: { name } }), ...options }.animation }).toEqual({ name, animation: 'none' });
    }
  });
});
