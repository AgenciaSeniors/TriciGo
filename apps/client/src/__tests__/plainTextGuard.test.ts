// On an iPhone, a text drawn with React Native's own Text stays cut in half when the person changes the text size with
// the app open (packages/ui/src/PlainText.tsx). Both apps and their shared pieces take Text or PlainText from @tricigo/ui.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../../..');
const FOLDERS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
/** Files that keep React Native's Text, with the reason. */
const ALLOWED: Record<string, string> = {
  'packages/ui/src/Text.tsx': 'the shared text, which follows the size itself',
  'packages/ui/src/PlainText.tsx': 'the piece that the rest use',
  'packages/ui/src/motion/OpeningSplash.tsx': 'the opening lasts 2 seconds',
  'packages/ui/src/motion/SuccessMark.tsx': 'the mark lasts a moment',
  'apps/client/app/dev/proxy-test.tsx': 'a page for the team',
};

const takesText = (source: string) => [...source.matchAll(/import\s+(?:[\w*]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]react-native['"]/g)]
  .some(([, names]) => names!.split(',').some((name) => /^Text(\s+as\s+\w+)?$/.test(name.trim())));
const files = FOLDERS.flatMap((folder) => (readdirSync(join(ROOT, folder), { recursive: true }) as string[])
  .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
  .map((file) => relative(ROOT, join(ROOT, folder, file)).split(sep).join('/')));

describe("React Native's Text", () => {
  const found = files.filter((file) => takesText(readFileSync(join(ROOT, file), 'utf8')));

  it('is read from every screen', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(takesText("import {\n  View,\n  Text as RNText,\n} from 'react-native';")).toBe(true);
    expect(takesText("import { TextInput, type TextProps } from 'react-native';")).toBe(false);
  });

  it('is not taken directly: use Text or PlainText of @tricigo/ui', () => {
    expect(found.filter((file) => !ALLOWED[file])).toEqual([]);
  });

  it('has no old exception', () => {
    expect(Object.keys(ALLOWED).filter((file) => !found.includes(file))).toEqual([]);
  });
});
