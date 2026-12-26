import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const installed = (name: string) => (require(`${name}/package.json`) as { version: string }).version;
const atLeast = (version: string, minimum: string) => {
  const numbers = (v: string) => v.split('.').map(Number);
  const [a, b] = [numbers(version), numbers(minimum)];
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return true;
};

describe('the library that moves the trip sheet (TG-325)', () => {
  it('is new enough to keep the sheet where it stopped', () => {
    // Reanimated 4.3.0 to 4.3.2 forgets a finished position after 2 s, even when React never got it
    // (software-mansion/react-native-reanimated#9527). The next render sent the driver's trip sheet
    // back to where it starts, under the screen: a map without "Llegué", chat, cancel or SOS.
    expect(atLeast(installed('react-native-reanimated'), '4.3.3'), installed('react-native-reanimated')).toBe(true);
  });

  it('compares versions by number, not by text', () => {
    expect(atLeast('4.10.0', '4.3.3')).toBe(true);
    expect(atLeast('4.3.2', '4.3.3')).toBe(false);
    expect(atLeast('5.0.0', '4.3.3')).toBe(true);
  });
});
