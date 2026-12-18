import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

// QA trace logs must not ship (TG-88). A `[QA-DEBUG …]` console.log in the
// rider's cancelRide printed a stack trace on every cancellation in production.
// Scans the same roots as noHardcodedSupportPhone: src/ and app/ of every app
// and package, tests excluded.

const ROOT = resolve(__dirname, '../../../..');
const SKIP_DIRS = new Set(['node_modules', 'store-metadata', '__tests__', '.next', 'dist', '.expo']);
const EXTENSIONS = ['.ts', '.tsx'];

/** A QA trace tag, or a console call that prints the caller's stack. */
const NEEDLES: RegExp[] = [/\[QA-DEBUG/, /console\.(?:log|info|warn|debug)\([^;]*new Error\(\)\.stack/];

function isTestFile(name: string): boolean {
  return /\.(test|spec)\.tsx?$/.test(name);
}

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full, out);
    } else if (EXTENSIONS.some((ext) => name.endsWith(ext)) && !isTestFile(name)) {
      out.push(full);
    }
  }
}

function sourceRoots(): string[] {
  const roots: string[] = [];
  for (const group of ['apps', 'packages']) {
    const groupDir = join(ROOT, group);
    if (!existsSync(groupDir)) continue;
    for (const pkg of readdirSync(groupDir)) {
      roots.push(join(groupDir, pkg, 'src'), join(groupDir, pkg, 'app'));
    }
  }
  return roots;
}

describe('no QA debug logs in shipped code', () => {
  it('finds the needles it looks for', () => {
    const leftover = "console.log('[QA-DEBUG cancelRide] CALLED', { reason, stack: new Error().stack?.split('\\n') });";
    for (const needle of NEEDLES) expect(leftover).toMatch(needle);
    expect("logger.warn('cancel failed', { error: String(err) });").not.toMatch(NEEDLES[1]!);
  });

  it('keeps QA trace logs out of apps/ and packages/ source', () => {
    const files: string[] = [];
    for (const root of sourceRoots()) walk(root, files);
    expect(files.length).toBeGreaterThan(100);
    const offenders = files
      .filter((file) => {
        const source = readFileSync(file, 'utf8');
        return NEEDLES.some((needle) => needle.test(source));
      })
      .map((file) => file.slice(ROOT.length + 1).replace(/\\/g, '/'))
      .sort();
    expect(offenders).toEqual([]);
  });
});
