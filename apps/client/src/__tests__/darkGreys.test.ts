// ============================================================
// TG-101 guard: the rider's dark surfaces and borders are the brand's navy
// (cuban-dark-* classes, cubanDark in @tricigo/theme), not a fixed grey.
//
// Scans apps/client and packages/ui, which the rider draws, for the three ways
// a dark grey got in:
//   - a class for the dark theme: dark:bg-neutral-800, dark:border-neutral-700…
//   - a color picked by the theme in code: isDark ? colors.neutral[900] : …,
//     or isDark ? 'bg-neutral-700' : …
//   - the old palette in the rider: darkColors.background, .border, .card, .hover
// and for a line drawn in a light grey with no color of its own in dark.
// Text and icon colors are not its business (textTokenContrast.test.ts).
// A new hit fails; an entry of ALLOWED that no longer matches anything fails too.
// ============================================================

import ts from 'typescript';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileNativewind } from '../../../driver/src/screens/__tests__/support/nativewindColors';

const REPO = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'packages/ui/src'];

/** `file` + the matched text → why it may stay grey. */
const ALLOWED: Array<{ file: string; match: string; reason: string }> = [
  { file: 'packages/ui/src/Skeleton.tsx', match: 'dark:border-neutral-800', reason: 'the loading blocks keep what TG-115 decided' },
  { file: 'packages/ui/src/Input.tsx', match: 'border-neutral-600', reason: 'the outline of a field, its only edge inside a card of the same navy' },
  { file: 'packages/ui/src/CardCountry.tsx', match: 'border-neutral-600', reason: 'the field of the country, drawn as Input (TG-491)' },
  { file: 'packages/ui/src/TripProgressBar.tsx', match: 'colors.neutral[700]', reason: 'the track of a progress bar: the navy border is 1.3:1 on the page and would hide how much is left' },
  { file: 'packages/ui/src/StatusStepper.tsx', match: 'bg-neutral-700', reason: 'variant="dark", which only the driver\'s sign-up uses' },
];

/** bg-, border-, border-t-, divide-… with a neutral from 600 to 900, with or without an opacity. */
const GREY_UTILITY = /^!?(?:bg|border(?:-[trblxyse])?|divide(?:-[xy])?)-neutral-(?:600|700|800|900)(?:\/.+)?$/;
const DARK_CONDITION = /^(?:isDark|dark|.*===\s*'dark')$/;
const LIGHT_CONDITION = /^(?:!\s*isDark|.*!==\s*'dark'|.*===\s*'light')$/;

interface Hit {
  line: number;
  text: string;
}

const parse = (source: string, file: string) =>
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** A piece of a string or of a template: where the classes are written. */
const isText = (node: ts.Node): node is ts.StringLiteralLike | ts.TemplateLiteralLikeNode =>
  ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);

/** The dark greys of a source, by the parser: comments do not count. */
function findDarkGreys(source: string, file: string, scanOldPalette: boolean): Hit[] {
  const sf = parse(source, file);
  const hits: Hit[] = [];
  const add = (node: ts.Node, text: string) => hits.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text });

  /** `inDark`: the node only counts in the dark theme. */
  const visit = (node: ts.Node, inDark: boolean): void => {
    if (isText(node)) {
      for (const name of node.text.split(/\s+/)) {
        const variants = name.split(':');
        const utility = variants.pop() ?? '';
        if (GREY_UTILITY.test(utility) && (inDark || variants.includes('dark'))) add(node, name);
      }
    }
    if (scanOldPalette && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'darkColors' && /^(?:background|border|card|hover)$/.test(node.name.text)) {
      add(node, `darkColors.${node.name.text}`);
    }
    if (inDark && ts.isElementAccessExpression(node) && /^colors\.neutral\[(?:600|700|800|900)\]$/.test(node.getText(sf))) {
      add(node, node.getText(sf));
    }
    if (ts.isConditionalExpression(node)) {
      const condition = node.condition.getText(sf);
      visit(node.condition, inDark);
      visit(node.whenTrue, !LIGHT_CONDITION.test(condition) && (inDark || DARK_CONDITION.test(condition)));
      visit(node.whenFalse, !DARK_CONDITION.test(condition) && (inDark || LIGHT_CONDITION.test(condition)));
      return;
    }
    ts.forEachChild(node, (child) => visit(child, inDark));
  };
  visit(sf, false);
  return hits;
}

/** The lines written with a light grey and no dark border: they shine on a navy page. */
function findLightLines(source: string, file: string): Hit[] {
  const sf = parse(source, file);
  const hits: Hit[] = [];
  // Every text of the className, also inside an expression: the dark border can be in another one.
  const textsOf = (node: ts.Node): string[] => [
    ...(ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) ? [node.text] : []),
    ...node.getChildren(sf).flatMap(textsOf),
  ];
  const visit = (node: ts.Node): void => {
    // A Card has its own dark border.
    const onCard = ts.isJsxAttribute(node) && node.parent.parent.tagName.getText(sf) === 'Card';
    if (ts.isJsxAttribute(node) && !onCard && node.name.getText(sf) === 'className' && node.initializer) {
      const names = textsOf(node.initializer).flatMap((text) => text.split(/\s+/));
      const line = names.find((name) => /^border-neutral-(?:50|100|200)$/.test(name));
      if (line && !names.some((name) => /^dark:!?border-/.test(name))) {
        hits.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: line });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '__tests__') return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('dark greys detector', () => {
  const texts = (source: string) => findDarkGreys(source, 'x.tsx', true).map((hit) => hit.text);

  it('finds a dark class however it is written', () => {
    expect(texts('const a = <View className="bg-white dark:bg-neutral-800" />;')).toEqual(['dark:bg-neutral-800']);
    expect(texts('const a = <View className={`p-2 ${on ? "x" : "dark:border-t-neutral-700"} dark:active:bg-neutral-600`} />;'))
      .toEqual(['dark:border-t-neutral-700', 'dark:active:bg-neutral-600']);
    expect(texts('const a = <Card className="dark:!bg-neutral-800 dark:bg-neutral-900/80 dark:divide-neutral-700" />;'))
      .toEqual(['dark:!bg-neutral-800', 'dark:bg-neutral-900/80', 'dark:divide-neutral-700']);
  });

  it('finds the grey the dark branch of the code picks', () => {
    expect(texts('const a = isDark ? colors.neutral[900] : colors.neutral[50];')).toEqual(['colors.neutral[900]']);
    expect(texts('const a = on ? isDark ? colors.neutral[800] : p : isDark ? colors.neutral[700] : w;'))
      .toEqual(['colors.neutral[800]', 'colors.neutral[700]']);
    expect(texts("const a = !isDark ? 'bg-white' : 'bg-neutral-700';")).toEqual(['bg-neutral-700']);
    expect(texts("const a = scheme === 'dark' ? { bg: 'bg-neutral-800' } : null;")).toEqual(['bg-neutral-800']);
    expect(texts('const a = darkColors.card; const b = darkColors.background.primary;')).toEqual(['darkColors.card', 'darkColors.background']);
  });

  it('finds a light line with no dark border', () => {
    const lines = (source: string) => findLightLines(source, 'x.tsx').map((hit) => hit.text);
    expect(lines('const a = <View className="border-t border-neutral-100" />;')).toEqual(['border-neutral-100']);
    expect(lines('const a = <View className="border-t border-neutral-100 dark:border-cuban-dark-border" />;')).toEqual([]);
    expect(lines("const a = <View className={'border-t border-neutral-100'} />;")).toEqual(['border-neutral-100']);
    expect(lines('const a = <Card className="border-neutral-200" />;')).toEqual([]);
    expect(lines('const a = <View className={`p-2 ${last ? "" : "border-b border-neutral-200"}`} />;')).toEqual(['border-neutral-200']);
    expect(lines('const a = <View className={`border-b border-neutral-100 ${on ? "dark:border-cuban-dark-border" : ""}`} />;')).toEqual([]);
  });

  it('leaves the light theme, the texts, the comments and the navy alone', () => {
    expect(texts('const a = isDark ? cubanDark.bg.elev1 : colors.neutral[800];')).toEqual([]);
    expect(texts('const a = <View className="bg-neutral-900 dark:bg-white dark:text-neutral-700 dark:bg-cuban-dark-elev1" />;')).toEqual([]);
    expect(texts('// dark:bg-neutral-800\nconst a = darkColors.text.primary; /* isDark ? colors.neutral[900] : x */')).toEqual([]);
  });
});

describe('the rider paints its dark surfaces with the brand navy (TG-101)', () => {
  const files = ROOTS.flatMap((root) => sources(join(REPO, root)));
  const found = files.flatMap((path) => {
    const file = relative(REPO, path).replace(/\\/g, '/');
    return findDarkGreys(readFileSync(path, 'utf8'), path, file.startsWith('apps/client/')).map((hit) => ({ ...hit, file }));
  });
  const allowed = (hit: { file: string; text: string }) => ALLOWED.some((entry) => entry.file === hit.file && entry.match === hit.text);

  it('reads the sources', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it('has no dark grey outside the list', () => {
    expect(found.filter((hit) => !allowed(hit)).map((hit) => `${hit.file}:${hit.line} ${hit.text}`)).toEqual([]);
  });

  it('has no light line without its dark border', () => {
    const lines = files.flatMap((path) => findLightLines(readFileSync(path, 'utf8'), path)
      .map((hit) => `${relative(REPO, path).replace(/\\/g, '/')}:${hit.line} ${hit.text}`));
    expect(lines).toEqual([]);
  });

  // A misspelled class (cuban-dark-elev3) paints nothing and nothing fails.
  it('uses only navy classes that Tailwind generates', async () => {
    const names = new Set<string>();
    const collect = (node: ts.Node): void => {
      if (isText(node)) for (const name of node.text.split(/\s+/)) if (name.includes('-cuban-dark-')) names.add(name);
      ts.forEachChild(node, collect);
    };
    for (const path of files) collect(parse(readFileSync(path, 'utf8'), path));
    expect(names.size).toBeGreaterThan(5);
    const compiled = await compileNativewind(names, { appConfig: createRequire(import.meta.url)('../../tailwind.config.js') });
    expect([...names].filter((name) => !compiled.has(name))).toEqual([]);
  });

  // The violets and near blacks that the driver's sign-up cards still had: a dark surface is the brand's navy.
  // Screen draws the driver's pages: its test, darkNavy.test.ts, comes with #2173.
  it('has no loose dark in the shared components', () => {
    const loose = files.filter((path) => path.includes(join('packages', 'ui')) && !path.endsWith('Screen.tsx')).flatMap((path) =>
      (readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
        .match(/#(?:0d0d1a|1a1a2e|252540|141418|181818|171717|1a1a1a|111111)\b/gi) ?? [])
        .map((hex) => `${relative(REPO, path).replace(/\\/g, '/')} ${hex}`));
    expect(loose).toEqual([]);
  });

  it('has no stale entry in the list', () => {
    expect(ALLOWED.filter((entry) => !found.some((hit) => hit.file === entry.file && hit.text === entry.match))).toEqual([]);
  });
});
