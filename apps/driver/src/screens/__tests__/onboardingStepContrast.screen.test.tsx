import { expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import Documents from '../../../app/onboarding/documents';
import Review from '../../../app/onboarding/review';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor } from './support/nativewindColors';

vi.mock('react-native', async original =>
  (await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()));
// The usual safe-area stub drops the className that paints Screen's background.
vi.mock('react-native-safe-area-context', async original => ({
  ...await original<typeof import('react-native-safe-area-context')>(),
  SafeAreaView: (await import('react-native')).View,
}));
vi.mock('nativewind', async original => ({
  ...await original<typeof import('nativewind')>(),
  useColorScheme: () => ({ colorScheme: 'light' }),
}));

it.each([
  { current: 'docs', Screen: Documents },
  { current: 'review', Screen: Review },
])('keeps every step readable on the fixed dark $current screen', async ({ current, Screen }) => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  useOnboardingStore.getState().reset();
  useOnboardingStore.setState({ driverProfileId: 'profile-qa' });
  useAuthStore.getState().setUser({ id: 'qa-step-rider', full_name: 'QA' } as never);
  const { container } = await renderScreen(Screen);
  const nw = await compileNativewind(allClasses(container));
  for (const step of ['personal_short', 'vehicle', 'docs', 'review']) {
    const el = getByText(tr('onboarding.step_' + step, { ns: 'driver' }));
    expect(el.getAttribute('aria-current') === 'step').toBe(step === current);
    const ink = textColor(el, nw, 'light');
    if (!ink) throw new Error('Missing label color for ' + step);
    const bg = backgroundBehind(el, nw, 'light', parseColor('#ffffff')!);
    expect(hex(bg).toLowerCase()).toBe('#0d0d1a');
    const fg = over(ink.color, bg);
    expect.soft(contrast(fg, bg), step + ': ' + hex(fg) + ' on ' + hex(bg)).toBeGreaterThanOrEqual(4.5);
  }
  expect(backend.requests.filter(req => req.method !== 'GET')).toHaveLength(0);
});
