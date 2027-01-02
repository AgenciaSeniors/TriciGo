// ============================================================
// TG-7 — the typefaces the rider app asks for are the ones it loads.
//
// A font name that is not loaded shows the phone's own font and says nothing.
// The rider asked for Inter, which only the driver loads, in 11 places, and the
// theme offered `sans: 'Inter'` to both. What a person sees did not change here:
// the places that are left are listed, and the list can only get shorter.
//
// Read from the source: the font files are binary assets only Metro can load.
// apps/driver/src/lib/__tests__/appFonts.test.ts does the same for the driver.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fontFamily } from '@tricigo/theme';

const REPO = join(__dirname, '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

/** Each name the rider asks for and does not load: the phone's own font is what shows. */
const NOT_LOADED: Record<string, Record<string, number>> = {
  'apps/client/app/(tabs)/index.tsx': { Inter: 4, Inter_500Medium: 2 },
  'packages/ui/src/BalanceHeroCard.tsx': { Inter_500Medium: 1 },
  'packages/ui/src/RecentPlacesList.tsx': { Inter_400Regular: 2 },
  'packages/ui/src/WeatherChip.tsx': { Inter_500Medium: 1 },
};

/** The family without the weight: iPhone finds the loaded Montserrat, Android shows Roboto. */
const IPHONE_ONLY: Record<string, Record<string, number>> = {
  'apps/client/app/(tabs)/_layout.tsx': { Montserrat: 1 },
};

/** Families every phone has. */
const SYSTEM = new Set(['monospace', 'System']);

function parse(path: string): ts.SourceFile {
  return ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function sources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The names `useFonts` gets: an object written in place, or the constant that holds it. */
function loadedFonts(path: string): Set<string> {
  const names = new Set<string>();
  walk(parse(path), (n) => {
    const list = ts.isCallExpression(n) && n.expression.getText() === 'useFonts' ? n.arguments[0]
      : ts.isVariableDeclaration(n) && n.name.getText() === 'APP_FONTS' ? n.initializer
      : undefined;
    if (list && ts.isObjectLiteralExpression(list)) for (const p of list.properties) names.add(p.name!.getText());
  });
  return names;
}

/** Every name given to `fontFamily` in a file. A list with commas is CSS, for the web version. */
function askedFonts(path: string): string[] {
  const names: string[] = [];
  walk(parse(path), (n) => {
    if (!(ts.isPropertyAssignment(n) || ts.isJsxAttribute(n)) || n.name.getText() !== 'fontFamily' || !n.initializer) return;
    walk(n.initializer, (value) => {
      if (ts.isStringLiteralLike(value) && !value.text.includes(',')) names.push(value.text);
    });
  });
  return names;
}

const rider = loadedFonts('apps/client/app/_layout.tsx');
const driver = loadedFonts('apps/driver/src/lib/appFonts.ts');

describe('the typefaces of the rider app', () => {
  it('found the fonts both apps load', () => {
    expect(rider).toContain('Montserrat_700Bold');
    expect(driver).toContain('Inter_700Bold');
  });

  it('the theme names only faces that both apps load', () => {
    for (const [token, name] of Object.entries(fontFamily)) {
      expect(rider, `fontFamily.${token} in the rider`).toContain(name);
      expect(driver, `fontFamily.${token} in the driver`).toContain(name);
    }
  });

  it('asks only for faces it loads, except the places in the list', () => {
    const files = ['apps/client/app', 'apps/client/src', 'packages/ui/src'].flatMap(sources);
    const missing: Record<string, Record<string, number>> = {};
    let asked = 0;
    for (const path of files) {
      for (const name of askedFonts(path)) {
        asked += 1;
        if (rider.has(name) || SYSTEM.has(name)) continue;
        (missing[path] ??= {})[name] = (missing[path]![name] ?? 0) + 1;
      }
    }
    expect(asked).toBeGreaterThan(50); // the scan found the styles
    // A new name here is a font nobody will see. A place that is gone leaves the list too.
    expect(missing).toEqual({ ...NOT_LOADED, ...IPHONE_ONLY });
  });
});
