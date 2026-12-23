// ============================================================
// TG-326: with the goal field focused and the keyboard open, the first tap on
// "Guardar meta" must reach the button. React Native's ScrollView takes that
// tap to dismiss the keyboard unless keyboardShouldPersistTaps is "handled".
//
// react-native-web ignores the prop and jsdom has no responder system, so the
// test wraps ScrollView in a marker that records the prop on the DOM and reads
// the nearest marker above the button. The tap itself is checked on a device.
// ============================================================

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import EarningsScreen from '../../../app/(tabs)/earnings';

vi.mock('react-native', async (importOriginal) => {
  const RN = await importOriginal<typeof import('react-native')>();
  // react-native-web writes dataSet as data-* attributes; RN's types do not know it.
  const marker = (scroll: string, persistTaps: unknown) =>
    ({ dataSet: { scroll, persistTaps: String(persistTaps ?? 'omitted') } }) as object;
  const ScrollView = React.forwardRef<unknown, Record<string, unknown>>((props, ref) => (
    <RN.View {...marker('ScrollView', props.keyboardShouldPersistTaps)}>
      <RN.ScrollView {...props} ref={ref as never} />
    </RN.View>
  ));
  return { ...RN, ScrollView };
});

const DRIVER = 'd0000000-0000-4000-8000-000000000326';
const PROFILE = 'df000000-0000-4000-8000-000000000326';

function nearestScroll(el: HTMLElement): HTMLElement {
  const marker = el.closest<HTMLElement>('[data-scroll]');
  if (!marker) throw new Error('No scroll view above the button');
  return marker;
}

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
});

describe('driver Earnings first tap (TG-326)', () => {
  it('"Guardar meta" sits in a scroll view that lets a handled tap through', async () => {
    await renderScreen(EarningsScreen);
    const setGoal = tr('earnings.set_goal', { ns: 'driver' });
    await waitFor(() => getButton(setGoal));
    await press(getButton(setGoal));
    await typeInto(getField(tr('earnings.goal_input', { ns: 'driver' })), '6500');

    for (const label of [tr('earnings.save_goal', { ns: 'driver' }), tr('earnings.cancel', { ns: 'driver' })]) {
      const marker = nearestScroll(getButton(label));
      expect(marker.dataset.scroll).toBe('ScrollView');
      expect(marker.dataset.persistTaps).toBe('handled');
    }
  });
});
