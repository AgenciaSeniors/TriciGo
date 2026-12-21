import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { cubanDark, cubanLight } from '../../../../packages/theme/src/colors';

// Until the web preset is connected, keep the scoped CSS fallbacks in sync.
it('uses the shared paper, card and readable ink in both profile themes', () => {
  const css = readFileSync(resolve(__dirname, '../components/ui/info.module.css'), 'utf8');
  for (const [name, light, dark] of [
    ['paper', cubanLight.bg.paper, cubanDark.bg.paper],
    ['surface', cubanLight.bg.elev1, cubanDark.bg.elev1],
    ['ink', cubanLight.ink.primary, cubanDark.ink.primary],
    ['muted', cubanLight.ink.secondary, cubanDark.ink.secondary],
    ['line', cubanLight.bg.elev2, cubanDark.border],
  ]) {
    expect(css).toContain(`--${name}: light-dark(${light}, ${dark})`);
  }
});
