import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// TG-150: on an iPhone this button lost its shape (no border, no padding, the content in a column). It
// gave Pressable its layout from a style FUNCTION, which iOS dropped; the same
// had happened on Android in some places (CLAUDE.md, "Una función-estilo de Pressable"). react-native-web
// applies it, so a rendered test cannot see the difference: this reads what each button is given.

// A Windows checkout has the files in CRLF; the markers and the end of a tag are written with \n.
const source = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

/** The opening tag, with all its props, of the button that has `marker` in it or inside it. */
function buttonTag(file: string, marker: string): string {
  const code = source(file);
  const at = code.indexOf(marker);
  if (at < 0) throw new Error(`${marker} is not in ${file}`);
  const start = code.lastIndexOf('<Pressable', at);
  const end = code.slice(start).search(/\n\s*\/?>\n/);
  return code.slice(start, start + end);
}

it.each([
  ['src/components/BookingStopRows.tsx', "t('ride.add_stop'"],
  ['app/(tabs)/wallet.tsx', "accessibilityLabel={t('wallet.recharge')}"],
  ['app/(tabs)/wallet.tsx', "accessibilityLabel={t('wallet.gift', { defaultValue: 'Regalar' })}"],
  // Seen on the emulator (P21): 16 by 17 on Android, with no background.
  ['app/(tabs)/profile.tsx', 'name="pencil"'],
])('%s: %s has its layout in a plain style object', (file, marker) => {
  expect(buttonTag(file, marker)).not.toMatch(/style=\{\(/);
});
