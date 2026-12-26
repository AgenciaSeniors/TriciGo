// TG-100: <Text color="error"> follows the theme (dark red in light). A screen
// that is Screen bg="dark" in either theme would then draw a dark red on navy,
// so every error text there carries the fixed light ink inline.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const APPS = ['apps/driver/app', 'apps/client/app'].map((d) => join(__dirname, '..', '..', '..', '..', d));
const ROOT = join(__dirname, '..', '..', '..', '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

/** Files whose every <Screen> is bg="dark". */
const alwaysDark = APPS.flatMap(files).filter((f) => {
  const screens = readFileSync(f, 'utf8').match(/<Screen\b[^>]*>/g) ?? [];
  return screens.length > 0 && screens.every((s) => /\bbg="dark"/.test(s));
});

describe('error texts on always-dark screens (TG-100)', () => {
  it('finds the always-dark screens', () => {
    expect(alwaysDark.map((f) => relative(ROOT, f).replace(/\\/g, '/'))).toContain('apps/driver/app/(auth)/login.tsx');
  });
  it.each(alwaysDark.map((f) => [relative(ROOT, f).replace(/\\/g, '/'), f]))('%s', (_name, f) => {
    const tags = readFileSync(f, 'utf8').match(/<Text\b[^>]*\bcolor="error"[^>]*>/g) ?? [];
    for (const tag of tags) expect(tag, tag).toContain('style={{ color: colors.error.onDark }}');
  });
});
