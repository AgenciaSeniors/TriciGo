// The red buttons of both apps: white on the red of errors was 3.76:1 (P11, seen on the emulator).
// react-native-web ignores className, so the colours are the ones NativeWind compiles for the
// classes the real page draws. The rider app has the same test over its own page.

import { afterEach, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, parseColor, textColor } from './support/nativewindColors';
import SafetyScreen from '../../../app/profile/safety';

vi.mock('react-native', async (orig) =>
  (await import('./support/nativewindColors')).classNameRecorder(await orig<Record<string, unknown>>()));

const DRIVER = { id: '11111111-1111-4111-8111-111111111111', role: 'driver', full_name: 'QA' };
const page = parseColor('#FFFFFF')!;

afterEach(() => vi.restoreAllMocks());

it.each(['light', 'dark'] as const)('SOS and the numbers of an emergency are readable at rest and while touched, with the phone in the %s theme', async (scheme) => {
  installFakeSupabase().onPath('/rest/v1/', (request) => emptyRestResponse(request));
  useAuthStore.setState({ user: DRIVER as never, isAuthenticated: true, isLoading: false });
  const { container } = await renderScreen(SafetyScreen);
  await waitFor(() => getButton(/^SOS/));
  for (const [pressed, red] of [[false, '#DC2626'], [true, '#991B1B']] as const) {
    const nw = await compileNativewind(allClasses(container), undefined, pressed);
    for (const title of ['safety.police_number', 'safety.ambulance_number', 'safety.fire_number', 'safety.sos_title']) {
      const label = getByText(tr(title));
      const fill = backgroundBehind(label, nw, scheme, page);
      expect(contrast(textColor(label, nw, scheme)!.color, fill), hex(fill)).toBeGreaterThanOrEqual(4.5);
      expect(hex(fill)).toBe(red);
    }
  }
});
