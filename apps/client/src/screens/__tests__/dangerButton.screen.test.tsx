// The red buttons of both apps: white on the red of errors was 3.76:1 (P11, seen on the emulator).
// react-native-web ignores className, so the colours are the ones NativeWind compiles for the
// classes the real page draws. The driver app has the same test over its own page.

import { afterEach, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, parseColor, textColor } from '../../../../driver/src/screens/__tests__/support/nativewindColors';
import SafetyCenterScreen from '../../../app/profile/safety';

vi.mock('react-native', async (orig) =>
  (await import('../../../../driver/src/screens/__tests__/support/nativewindColors')).classNameRecorder(await orig<Record<string, unknown>>()));

afterEach(() => vi.restoreAllMocks());

it.each(['light', 'dark'] as const)('the numbers of an emergency are readable at rest and while touched, in the %s theme', async (scheme) => {
  installFakeSupabase().onPath('/rest/v1/', (request) => emptyRestResponse(request));
  useAuthStore.setState({ user: { id: '22222222-2222-4222-8222-222222222222', role: 'customer', full_name: 'QA' } as never, isAuthenticated: true, isLoading: false });
  const { container } = await renderScreen(SafetyCenterScreen);
  await waitFor(() => getButton(/106/));
  const page = parseColor(scheme === 'light' ? '#FFFFFF' : '#111111')!;
  for (const [pressed, red] of [[false, '#DC2626'], [true, '#991B1B']] as const) {
    const nw = await compileNativewind(allClasses(container), undefined, pressed);
    for (const number of [/106$/, /104$/, /105$/]) {
      const label = getByText(number);
      const fill = backgroundBehind(label, nw, scheme, page);
      expect(contrast(textColor(label, nw, scheme)!.color, fill), hex(fill)).toBeGreaterThanOrEqual(4.5);
      // The red of the SOS button, and the one it fills with while held.
      expect(hex(fill)).toBe(red);
    }
  }
});
