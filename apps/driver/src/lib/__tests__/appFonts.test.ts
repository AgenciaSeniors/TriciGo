import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// TG-104: the driver app only loaded Inter, so every shared component that asks
// for Bricolage Grotesque, Instrument Serif or JetBrains Mono by name rendered
// in the system font on the driver's phone. Checked on the source: the font
// files are binary assets that only Metro can load.

const REPO = join(__dirname, '..', '..', '..', '..', '..');

function read(rel: string): string {
  return readFileSync(join(REPO, rel), 'utf8');
}

function parse(rel: string): ts.SourceFile {
  return ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

function sourceFiles(dirRel: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(REPO, dirRel))) {
    const rel = `${dirRel}/${name}`;
    if (statSync(join(REPO, rel)).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(rel));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(rel);
    }
  }
  return out;
}

/** Keys of `export const APP_FONTS = { … }`. */
function appFontKeys(): string[] {
  const sf = parse('apps/driver/src/lib/appFonts.ts');
  let keys: string[] | undefined;
  walk(sf, (n) => {
    if (
      ts.isVariableDeclaration(n) &&
      n.name.getText() === 'APP_FONTS' &&
      n.initializer &&
      ts.isObjectLiteralExpression(n.initializer)
    ) {
      keys = n.initializer.properties.map((p) => p.name!.getText());
    }
  });
  if (!keys) throw new Error('APP_FONTS not found');
  return keys;
}

// Font names as `useFonts` registers them: <Family>_<weight><style>.
const FONT_NAME = /\b(?:Inter|BricolageGrotesque|InstrumentSerif|JetBrainsMono|Montserrat)_\d{3}[A-Za-z]+(?:_Italic)?\b/g;

/** Every font name a shared package asks for, with the files that ask. */
function sharedFontNames(): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const file of [...sourceFiles('packages/ui/src'), ...sourceFiles('packages/theme/src')]) {
    for (const name of read(file).match(FONT_NAME) ?? []) {
      names.set(name, [...(names.get(name) ?? []), relative(REPO, join(REPO, file))]);
    }
  }
  return names;
}

describe('TG-104: the driver loads the fonts the shared components ask for', () => {
  const loaded = new Set(appFontKeys());

  it('loads Instrument Serif and JetBrains Mono, as the rider does', () => {
    expect(loaded).toContain('InstrumentSerif_400Regular_Italic'); // DisplayHeading
    expect(loaded).toContain('InstrumentSerif_400Regular');
    expect(loaded).toContain('JetBrainsMono_400Regular');
    expect(loaded).toContain('JetBrainsMono_500Medium');
    expect(loaded).toContain('JetBrainsMono_600SemiBold'); // BalanceHeroCard
  });

  it('loads every font @tricigo/ui and @tricigo/theme name, except the rider-only Montserrat', () => {
    const shared = sharedFontNames();
    expect(shared.size).toBeGreaterThan(5); // the scan found the names
    const missing = [...shared]
      .filter(([name]) => !name.startsWith('Montserrat_') && !loaded.has(name))
      .map(([name, files]) => `${name} (${[...new Set(files)].join(', ')})`);
    expect(missing).toEqual([]);
  });

  it('imports every family one weight at a time, Inter included', () => {
    // The package root requires all 16 to 18 weights of a family, and Metro
    // ships every file it sees required: importing Inter from its root put
    // all 18 Inter files (6 MB) in the bundle for the 5 the driver uses.
    const sf = parse('apps/driver/src/lib/appFonts.ts');
    const imports = sf.statements.filter(ts.isImportDeclaration).map((d) => ({
      from: (d.moduleSpecifier as ts.StringLiteral).text,
      names: (d.importClause?.namedBindings as ts.NamedImports | undefined)?.elements.map((e) => e.name.getText()) ?? [],
    }));
    const families = imports.filter((i) => i.from.startsWith('@expo-google-fonts/'));
    expect(families.length).toBe(13);
    expect(families.length).toBe(appFontKeys().length); // one import per loaded font
    for (const { from, names } of families) {
      const weight = from.split('/')[2];
      expect(weight, from).toBeTruthy();
      expect(names, from).toHaveLength(1);
      expect(names[0]!.endsWith(`_${weight}`), from).toBe(true);
    }
  });

  it('the root layout waits for useAppFonts, which also opens on a font error', () => {
    const layout = read('apps/driver/app/_layout.tsx');
    expect(layout).not.toMatch(/\buseFonts\(/);
    expect(layout).toMatch(/const fontsLoaded = useAppFonts\(\);/);
    expect(layout).toMatch(/if \(!fontsLoaded\) \{\s*return null;/);

    const fonts = read('apps/driver/src/lib/appFonts.ts');
    expect(fonts).toMatch(/const \[loaded, error\] = useFonts\(APP_FONTS\);/);
    expect(fonts).toMatch(/return useFontGate\(loaded, error, FONT_GATE_HANDLERS\);/);
  });

  it('a slow load reaches Sentry: the gate hands its timeout to fontLoadReport', () => {
    // Without these, the gate opened with the system font and nobody learned it.
    const fonts = read('apps/driver/src/lib/appFonts.ts');
    expect(fonts).toMatch(/onError: \(error\) => Sentry\.captureException\(error\)/);
    expect(fonts).toMatch(/onTimeout: reportFontsTimedOut,/);
    expect(fonts).toMatch(/onLateSettle: reportFontsSettledLate,/);
  });
});
