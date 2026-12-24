// TG-457: coming back to the home with the dark theme flashed the light gray of React Navigation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { MAP_THEME } from '@tricigo/utils';

vi.mock('@react-navigation/native', () => ({
  DefaultTheme: { dark: false, fonts: {}, colors: { background: 'rgb(242, 242, 242)', card: 'rgb(255, 255, 255)', text: 'rgb(28, 28, 30)' } },
}));

import { mapSceneStyle } from '@/lib/mapScene';
import { navigationTheme } from '@/lib/navigationTheme';

describe('what the navigator paints behind the screens', () => {
  it('is the page of each theme, and nothing else of the navigator changes', () => {
    expect(navigationTheme('dark').colors.background).toBe(cubanDark.bg.paper);
    expect(navigationTheme('light').colors.background).toBe(cubanLight.bg.paper);
    expect(navigationTheme('dark').colors.card).toBe('rgb(255, 255, 255)');
  });

  it('reaches every group of routes: the root wraps its Stack with it', () => {
    const root = readFileSync(join(__dirname, '../../app/_layout.tsx'), 'utf8');
    expect(root).toMatch(/<ThemeProvider value=\{navigationTheme\(resolvedScheme\)\}>\s*<Stack /);
  });

  // The trip fades in over the scene of its tab: cream there was a flash on a dark phone.
  it("is the land of the map behind the home and the trip, in the phone's theme", () => {
    expect(mapSceneStyle('dark')).toEqual({ backgroundColor: MAP_THEME.dark.base.land });
    expect(mapSceneStyle('light')).toEqual({ backgroundColor: MAP_THEME.light.base.land });
    const tabs = readFileSync(join(__dirname, '../../app/(tabs)/_layout.tsx'), 'utf8');
    const home = tabs.slice(tabs.indexOf('name="index"'), tabs.indexOf('name="earnings"'));
    expect(home).toContain('sceneStyle: mapSceneStyle(phoneScheme)');
    expect(tabs).toContain('const phoneScheme = usePhoneScheme();');
  });
});
