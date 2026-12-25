import { expect, it, vi } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { Card } from '@tricigo/ui/Card';
import { RouteSummary } from '@tricigo/ui/RouteSummary';
import { cubanDark, cubanLight } from '@tricigo/theme';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
  type Scheme,
} from './support/nativewindColors';

const theme = vi.hoisted(() => ({ colorScheme: 'light' as Scheme }));
vi.mock('nativewind', () => ({ useColorScheme: () => theme }));
vi.mock('react-native', async (importOriginal) =>
  (await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
);

// The passenger's expanded trip details wrap the shared summary in an outlined card.
it.each(['light', 'dark'] as const)('TG-100 route captions have 4.5:1 contrast in %s mode', async (scheme) => {
  theme.colorScheme = scheme;
  const { container } = await renderScreen(() => (
    <Card variant="outlined">
      <RouteSummary
        pickupAddress="A"
        pickupNote="Side door"
        waypoints={[{ address: 'B', label: 'Stop 1' }]}
        dropoffAddress="C"
        dropoffNote="Front desk"
      />
    </Card>
  ));

  const nw = await compileNativewind(allClasses(container));
  const surface = scheme === 'dark' ? cubanDark : cubanLight;
  for (const label of ['Side door', 'Stop 1', 'Front desk']) {
    const element = getByText(label);
    const bg = backgroundBehind(element, nw, scheme, parseColor(surface.bg.paper)!);
    const fg = over(textColor(element, nw, scheme)!.color, bg);
    const detail = `${label} ${hex(fg)} on ${hex(bg)}`;
    expect.soft(contrast(fg, bg), detail).toBeGreaterThanOrEqual(4.5);
  }
});
