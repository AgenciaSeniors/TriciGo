// ============================================================
// TG-103: the root <Toast /> of the app draws the brand toasts.
//
// Without a `config`, react-native-toast-message draws its own white box with a
// light blue bar (#87CEFA) for info. The look lives in @tricigo/ui/BrandToast
// (tested in apps/client/src/screens/__tests__/brandToast.screen.test.tsx); this
// checks that the layout hands it to <Toast />, and that every toast type the app
// shows has a brand entry.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const appDir = resolve(__dirname, '../..');
const layout = readFileSync(resolve(appDir, 'app/_layout.tsx'), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === '__tests__') return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('root toast (TG-103)', () => {
  it('passes the brand config to the only <Toast /> of the layout', () => {
    const toasts = [...layout.matchAll(/<Toast\b[^>]*\/>/g)].map((m) => m[0].replace(/\s+/g, ' '));
    expect(toasts).toEqual(['<Toast config={brandToastConfig} />']);
    expect(layout).toMatch(/^import \{ brandToastConfig \} from '@tricigo\/ui\/BrandToast';$/m);
  });

  it('shows only the toast types the brand config draws', () => {
    const types = new Set<string>();
    for (const file of [...sourceFiles(resolve(appDir, 'app')), ...sourceFiles(resolve(appDir, 'src'))]) {
      const source = readFileSync(file, 'utf8');
      for (const call of source.matchAll(/Toast\.show\(/g)) {
        const literal = /type:\s*'([a-z_]+)'/.exec(source.slice(call.index, call.index + 400));
        if (literal) types.add(literal[1]!);
      }
    }
    expect(types.size).toBeGreaterThan(0);
    for (const type of types) expect(['success', 'info', 'error']).toContain(type);
  });
});
