// ============================================================
// TG-100: the light red (#EF4444) does not come back as a text color.
//
// On white it is 3.76:1 and on the cream page 3.65:1, where a text needs 4.5:1.
// An error is `<Text color="error">`, which has a red for each theme; on a
// surface that does not follow the theme it also takes a fixed ink inline:
// colors.error.dark (a card that stays white) or colors.error.onDark (a panel
// that is dark in both). The light red stays for icons, borders and fills.
//
// This parses the rider app, the driver app and the shared components, and fails
// on a text written with that red (a class, or the `color` of a style), and on
// `color="error"` without its ink in a panel that does not follow the theme. A color passed as
// a prop is not looked at: most of them are icons.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const SKIP_DIRS = new Set(['__tests__', 'node_modules']);

/** `text-error` and Tailwind's reds of the same lightness; `dark:text-red-400` is a red for dark surfaces. */
const LIGHT_RED_CLASS = /(?<![\w:-])!?text-(?:error|red-400|red-500)(?![\w-])/g;
/** The same red as a value. */
const LIGHT_RED_VALUE = /\bcolors\.error\.DEFAULT\b|\bstate\.danger\b|#ef4444\b(?![0-9a-f])/i;

/** Texts that read with the light red, as `file: what the code says`, and why. */
const READS: Record<string, string> = {
  'apps/client/app/profile/devices.tsx: color: danger': 'error.dark in light; the light red only on the dark page, 5.12:1',
  'apps/driver/app/(tabs)/profile.tsx: color: logoutColor': 'error.dark in light; the light red only on the dark card, 4.73:1',
  'apps/driver/src/components/earnings/PerformanceMetricsSection.tsx: color: cancellationOverPolicy ? midnightEmber.state.danger : midnightEmber.screen.text.primary':
    'a bold number of 24 px: 3.76:1, and a large text needs 3:1',
};

/**
 * Texts that still have to change, by file. They can be fixed in another branch
 * at any moment, so one that is gone does not fail here: take it off the list.
 */
const PENDING: Record<string, string[]> = {
  // The error of a field, and the driver forms: being changed in their own branches (TG-100).
  'packages/ui/src/Input.tsx': ['text-error'],
  'apps/driver/app/profile/add-vehicle.tsx': ['color: midnightEmber.state.danger'],
  'apps/driver/app/profile/cargo-settings.tsx': ['color: midnightEmber.state.danger'],
  'apps/driver/app/profile/edit-vehicle.tsx': ['color: midnightEmber.state.danger'],
  'apps/driver/app/profile/edit.tsx': ['color: midnightEmber.state.danger'],
  'apps/driver/app/wallet/gift.tsx': ['color: colors.error.DEFAULT'],
  'apps/driver/src/components/vehicle/PhotoSlotRow.tsx': ['color: midnightEmber.state.danger'],
  'apps/driver/src/components/vehicle/VehicleFields.tsx': ['color: midnightEmber.state.danger'],
  // Actions, amounts and statuses in red, not errors: 3.76:1 or less on their light surfaces.
  'apps/client/app/(tabs)/index.tsx': ["color: '#ef4444'"],
  'apps/client/app/(tabs)/rides.tsx': ["color: isCompleted ? '#22c55e' : '#ef4444'"],
  'apps/client/src/components/RideActiveView.tsx': ["color: isDark ? '#FCA5A5' : '#EF4444'"],
  'apps/client/src/components/profile/ProfileRow.tsx': ['color: labelColor'],
  'apps/driver/app/(tabs)/profile.tsx': ["color: '#EF4444'"],
  'apps/driver/app/(tabs)/trips.tsx': ["color: '#EF4444'"],
  'apps/driver/src/components/HomeBottomSheet.tsx': ['color: STATE_DANGER', 'color: accent'],
  'apps/driver/src/components/earnings/EarningsGoalCard.tsx': ['color: progressColor'],
  // Panels of the trip, dark in both themes: 4.27:1 on the sheet, 3.84:1 on its red tint.
  'apps/driver/src/components/trip/CancelTripSheet.tsx': ['color: c.state.danger'],
  'apps/driver/src/components/trip/GpsConsentBanner.tsx': ['color: accent'],
  'apps/driver/src/components/trip/TripCompleteView.tsx': ['color: midnightEmber.state.danger'],
  'apps/driver/src/components/trip/WaitTimer.tsx': ['color: statusColor'],
  // Nothing draws these today: two styles without a use, and components or props no screen passes.
  'apps/driver/app/(tabs)/index.tsx': ["color: '#ef4444'"],
  'packages/ui/src/MultiCurrencyPrice.tsx': ['text-red-500'],
  'packages/ui/src/QuotaCard.tsx': ['text-red-400'],
  'packages/ui/src/StatCard.tsx': ['text-red-400'],
};

interface Finding { file: string; line: number; text: string }

function strip(node: ts.Node): string {
  return node.getText().replace(/\s+/g, ' ');
}

/** Whether `node` can end up painting the light red: what a condition returns counts, the condition does not. */
function paintsLightRed(node: ts.Node, consts: Map<string, ts.Expression>, seen = new Set<string>()): boolean {
  if (ts.isConditionalExpression(node)) return paintsLightRed(node.whenTrue, consts, seen) || paintsLightRed(node.whenFalse, consts, seen);
  if (ts.isBinaryExpression(node) || ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
    let found = false;
    node.forEachChild((child) => { found = found || paintsLightRed(child, consts, seen); });
    return found;
  }
  if (ts.isIdentifier(node)) {
    const value = consts.get(node.text);
    if (!value || seen.has(node.text)) return false;
    return paintsLightRed(value, consts, new Set(seen).add(node.text));
  }
  return (ts.isPropertyAccessExpression(node) || ts.isStringLiteralLike(node)) && LIGHT_RED_VALUE.test(node.getText());
}

function lightRedTexts(file: string, source: string): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const consts = new Map<string, ts.Expression>();
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) consts.set(node.name.text, node.initializer);
    node.forEachChild(collect);
  };
  collect(sf);

  const out: Finding[] = [];
  const report = (node: ts.Node, text: string) =>
    out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      for (const [name] of node.text.matchAll(LIGHT_RED_CLASS)) report(node, name);
    }
    // The `color` of an icon is a prop, not a style: only styles are texts.
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'color' && paintsLightRed(node.initializer, consts)) report(node, strip(node));
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'color' && paintsLightRed(node.name, consts)) report(node, 'color');
    node.forEachChild(visit);
  };
  visit(sf);
  return out;
}

type Surface = 'colors.error.onDark' | 'colors.error.dark';

function attribute(el: ts.JsxOpeningLikeElement, name: string): string | undefined {
  const found = el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
  if (!found) return undefined;
  return found.initializer ? found.initializer.getText() : 'true';
}

/** The ink an error needs inside `el`, when `el` paints a surface that does not follow the theme. */
function fixedSurface(el: ts.JsxOpeningLikeElement): Surface | undefined {
  const tag = el.tagName.getText();
  // Its own background replaces the white of the theme: what is behind it shows, or that color.
  if (tag === 'Card' && attribute(el, 'theme') === '"light"' && attribute(el, 'style')?.includes('backgroundColor')) return undefined;
  if (tag === 'Card' && (attribute(el, 'forceDark') === 'true' || attribute(el, 'theme') === '"dark"')) return 'colors.error.onDark';
  if (tag === 'Card' && attribute(el, 'theme') === '"light"') return 'colors.error.dark';
  if (tag === 'Screen' && /^"(?:dark|mapDark)"$/.test(attribute(el, 'bg') ?? '')) return 'colors.error.onDark';
  if (tag === 'Screen' && attribute(el, 'bg') === '"lightPrimary"') return 'colors.error.dark';
  return undefined;
}

/** `<Text color="error">` without its ink, inside a panel that is the same in both themes. */
function errorsOnFixedSurfaces(file: string, source: string): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: Finding[] = [];
  const visit = (node: ts.Node, surface: Surface | undefined) => {
    let inside = surface;
    if (ts.isJsxElement(node)) inside = fixedSurface(node.openingElement) ?? surface;
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const isError = node.tagName.getText() === 'Text' && /['"]error['"]/.test(attribute(node, 'color') ?? '');
      if (isError && surface && !new RegExp(`${surface.replace(/\./g, '\\.')}\\b`).test(attribute(node, 'style') ?? '')) {
        out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: `needs ${surface}` });
      }
    }
    node.forEachChild((child) => visit(child, inside));
  };
  visit(sf, undefined);
  return out;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : sources(join(dir, e.name));
    return /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [];
  });
}

const FILES = ROOTS.flatMap((root) => sources(join(REPO, root)))
  .map((path) => ({ file: relative(REPO, path).replace(/\\/g, '/'), source: readFileSync(path, 'utf8') }));

describe('the light red is not a text color (TG-100)', () => {
  const read = (body: string) => lightRedTexts('x.tsx', body).map((f) => f.text);

  it('finds it in a class and in the color of a style', () => {
    expect(read('const map = { error: "text-error" };')).toEqual(['text-error']);
    expect(read('<Text className={`mt-1 ${big} text-red-500`} />')).toEqual(['text-red-500']);
    expect(read('<Text className={bad ? "text-red-400 mt-1" : ""} />')).toEqual(['text-red-400']);
    expect(read('<Text style={{ color: colors.error.DEFAULT }} />')).toEqual(['color: colors.error.DEFAULT']);
    expect(read('<Text style={[a, bad && { color: midnightEmber.state.danger }]} />')).toEqual(['color: midnightEmber.state.danger']);
    expect(read('<p style={{ color: ok ? "#22c55e" : "#EF4444" }} />')).toEqual(['color: ok ? "#22c55e" : "#EF4444"']);
    expect(read('const red = c.state.danger; const tint = bad ? red : ink; <Text style={{ color: tint }} />')).toEqual(['color: tint']);
  });

  it('leaves out the inks of an error, the reds for dark surfaces, icons, borders and fills', () => {
    expect(read('const map = { error: "text-error-dark dark:text-error-light" };')).toEqual([]);
    expect(read('<Text className="text-red-700 dark:text-red-400" />')).toEqual([]);
    expect(read('<Text style={{ color: isDark ? colors.error.light : colors.error.dark }} />')).toEqual([]);
    expect(read('<Text style={{ color: status === "danger" ? ink : other }} />')).toEqual([]);
    expect(read('<Ionicons name="warning" color={colors.error.DEFAULT} />')).toEqual([]);
    expect(read('<View className="bg-error/20 border-red-500" style={{ borderColor: colors.error.DEFAULT, backgroundColor: "#ef4444" }} />')).toEqual([]);
  });

  it('no text of the apps is written with it', () => {
    expect(FILES.length).toBeGreaterThan(300);
    const found = FILES.flatMap(({ file, source }) => lightRedTexts(file, source));
    const unknown = found.filter((f) => !READS[`${f.file}: ${f.text}`] && !PENDING[f.file]?.includes(f.text));
    expect(unknown.map((f) => `${f.file}:${f.line} ${f.text}`)).toEqual([]);
    // An exception that no longer finds anything goes away.
    const texts = new Set(found.map((f) => `${f.file}: ${f.text}`));
    expect(Object.keys(READS).filter((key) => !texts.has(key))).toEqual([]);
  }, 60_000);
});

describe('an error on a surface that does not follow the theme (TG-100)', () => {
  const read = (body: string) => errorsOnFixedSurfaces('x.tsx', body).map((f) => f.text);

  it('needs the ink of that surface', () => {
    const dark = ['needs colors.error.onDark'];
    const light = ['needs colors.error.dark'];
    expect(read('<Screen bg="dark"><View><Text color="error">x</Text></View></Screen>')).toEqual(dark);
    expect(read('<Screen bg="dark">{bad && <Text color={bad ? "error" : "primary"} />}</Screen>')).toEqual(dark);
    expect(read('<Card theme="light"><Text color="error">x</Text></Card>')).toEqual(light);
    expect(read('<Screen bg="dark"><Card theme="light"><Text color="error" style={{ color: colors.error.onDark }} /></Card></Screen>')).toEqual(light);
    expect(read('<Card theme="light"><Text color="error" style={{ color: colors.error.dark }} /></Card>')).toEqual([]);
    expect(read('<Screen bg="dark"><Card forceDark><Text color="error" style={{ color: colors.error.onDark }} /></Card></Screen>')).toEqual([]);
    expect(read('<Screen bg={isDark ? "dark" : "white"}><Card><Text color="error" /></Card></Screen>')).toEqual([]);
    expect(read('<Card theme="light" style={{ backgroundColor: tint }}><Text color="error" /></Card>')).toEqual([]);
  });

  it('and has it in the apps', () => {
    expect(FILES.flatMap(({ file, source }) => errorsOnFixedSurfaces(file, source)).map((f) => `${f.file}:${f.line} ${f.text}`)).toEqual([]);
  }, 60_000);
});
