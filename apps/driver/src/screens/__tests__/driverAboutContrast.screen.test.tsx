import { useEffect } from 'react';
import { useColorScheme } from 'nativewind';
import { describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { cubanLight, cubanDark } from '@tricigo/theme';
import { setThemeMode, useSystemThemeSync, useThemeStore } from '@/stores/theme.store';
import AboutScreen from '../../../app/profile/about';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, parseColor, textColor,
} from './support/nativewindColors';
import { schemes, startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);

// Mirror the theme sync in app/_layout.tsx, including a previously saved preference.
function App() {
  const scheme = useThemeStore((s) => s.resolvedScheme);
  const { setColorScheme } = useColorScheme();
  useSystemThemeSync();
  useEffect(() => { setColorScheme(scheme); }, [scheme, setColorScheme]);
  return <AboutScreen />;
}

describe.each(['light', 'dark'] as const)('About description on a %s phone', (phone) => {
  it.each(['light', 'dark'] as const)('has readable contrast with the %s theme saved', async (scheme) => {
    startPhone(phone);
    setThemeMode(scheme);
    const { container } = await renderScreen(App);
    expect(schemes()).toEqual({ reactNative: scheme, nativewind: scheme });
    const paragraph = getByText(tr('profile.about_description'));
    const nw = await compileNativewind(allClasses(container));
    const ink = textColor(paragraph, nw, scheme);
    if (!ink) throw new Error('The About description has no text color');
    // The screen-test safe area drops the page background classes.
    const page = parseColor(scheme === 'dark' ? cubanDark.bg.paper : cubanLight.bg.paper)!;
    const card = backgroundBehind(paragraph, nw, scheme, page);
    expect(contrast(ink.color, card), `${hex(ink.color)} on ${hex(card)}`).toBeGreaterThanOrEqual(4.5);
  });
});
