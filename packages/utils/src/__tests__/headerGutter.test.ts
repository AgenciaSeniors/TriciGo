/**
 * The shared header starts 20 pt from the side on every screen of both apps (TG-104). A `px-4` in the
 * view around it is 14 pt on the phone, and inside `<Screen padded>` it adds up to 34: the rider's chat
 * and legal pages were like that. The margin is SCREEN_GUTTER, inline, or the one of `Screen`.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
/** A view and, right inside it (a comment at most between them), the header. */
const AROUND = /<(?:View|ScrollView)\b([^>]*)>\s*(?:\{\/\*(?:(?!\*\/)[\s\S])*\*\/\}\s*)?<(?:Profile)?ScreenHeader\b/g;
const OWN_SIDE = /className="[^"]*(?<![\w-])(?:p|px|pl|mx|ml)-(?!0\b)/;

const ownSideMargins = (source: string) =>
  [...source.matchAll(AROUND)].filter((m) => OWN_SIDE.test(m[1] ?? '')).length;

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : walk(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

describe('the side margin of the shared header', () => {
  it('sees a margin of its own', () => {
    expect(ownSideMargins('<View className="px-4 py-3">\n  <ScreenHeader title="Chat" />')).toBe(1);
    expect(ownSideMargins('<View className="pt-4 px-4">{/* why > what */}<ProfileScreenHeader')).toBe(1);
    expect(ownSideMargins('<View className="pt-4 pb-3" style={{ paddingHorizontal: SCREEN_GUTTER }}><ScreenHeader')).toBe(0);
  });

  it('no screen gives it one', () => {
    const files = ROOTS.flatMap((root) => walk(path.join(REPO, root)));
    const sources = files.map((file) => [path.relative(REPO, file), fs.readFileSync(file, 'utf8')] as const);
    expect(sources.filter(([, source]) => /<(?:Profile)?ScreenHeader\b/.test(source)).length).toBeGreaterThan(40);
    expect(sources.filter(([, source]) => ownSideMargins(source) > 0).map(([file]) => file)).toEqual([]);
  });
});
