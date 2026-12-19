// ============================================================
// Guardrail: a color passed to <Card> through className must be the
// color that renders.
//
// NativeWind does not apply conflicting classes in the order they are
// written. react-native-css-interop sorts the rules that match by
// specificity and then by their order in the compiled stylesheet, which
// Tailwind sorts alphabetically within a utility. Card puts its own
// background and border classes in the same className (bg-white for
// theme="light", bg-neutral-50 / dark:bg-cuban-dark-elev1 for "filled", …), so
// `<Card theme="light" className="bg-orange-50">` renders white: .bg-white
// comes after .bg-orange-50. With forceDark, Card sets the background as an
// inline style, which beats ordinary utilities. Nothing fails, the tint never
// shows, so this is checked here instead of by eye.
//
// For every <Card> in the current app and the shared fleet screens
// (packages/ui/src/fleet) this compiles Card's classes and the
// caller's with the app's Tailwind config through NativeWind's own compiler,
// and reports each background or border color from className that loses, in
// light or dark mode, or that the theme does not define. A card that needs
// its own color is a TintedCard (packages/ui/src/TintedCard.tsx), which has no
// color to lose to and is only checked for colors the theme does not define.
// ============================================================

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
import postcss from 'postcss';
import tailwindcss, { type Config } from 'tailwindcss';
import { cssToReactNativeRuntime } from 'react-native-css-interop/dist/css-to-rn';

const CARD_SOURCE = path.resolve(__dirname, '../../packages/ui/src/Card.tsx');
const FLEET_SCREENS = path.resolve(__dirname, '../../packages/ui/src/fleet');

type Prop = 'bg' | 'border';
type Mode = 'light' | 'dark';

interface CardUsage {
  where: string;
  label?: string;
  base: string[];
  /** Classes the caller passes; for a dynamic className, every literal in it. */
  extra: string[];
  /** Colors Card sets as an inline style (forceDark / theme="dark"). */
  inline: Set<Prop>;
}

// Card's own classes, read from the component so a change there is picked up.
function readCard() {
  const src = fs.readFileSync(CARD_SOURCE, 'utf8');
  const variants: Record<string, string> = {};
  for (const m of src.matchAll(/^\s+(elevated|outlined|filled|surface): '([^']+)'/gm)) variants[m[1]!] = m[2]!;
  const light = src.match(/const lightThemeClass = '([^']+)'/)?.[1];
  const forceDark: Record<string, string> = {};
  const block = src.match(/const forceDarkStyles[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? '';
  for (const m of block.matchAll(/^\s+(\w+): \{([^}]*)\}/gm)) forceDark[m[1]!] = m[2]!;
  if (Object.keys(variants).length !== 4 || !light || Object.keys(forceDark).length !== 4) {
    throw new Error(`Could not read Card's classes from ${CARD_SOURCE}; update this test to match it.`);
  }
  return { variants, light, forceDark };
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

function stringsIn(node: ts.Node): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.flatMap((span) => [...stringsIn(span.expression), span.literal.text])];
  }
  const out: string[] = [];
  node.forEachChild((child) => { out.push(...stringsIn(child)); });
  return out;
}

// The same screen may contain multiple cards with identical colors. Use
// stable translation keys rather than source lines to identify the intended ones.
type CardLabels = Record<string, readonly string[]>;

function cardUsages(app: string, labels: CardLabels): CardUsage[] {
  const card = readCard();
  const usages: CardUsage[] = [];
  for (const file of [...walk(path.join(app, 'app')), ...walk(path.join(app, 'src')), ...walk(FLEET_SCREENS)]) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      const tag = ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node) ? node : null;
      const name = tag?.tagName.getText(sf);
      if (tag && (name === 'Card' || name === 'TintedCard')) {
        const attrs = new Map<string, ts.JsxAttribute>();
        for (const a of tag.attributes.properties) if (ts.isJsxAttribute(a)) attrs.set(a.name.getText(sf), a);
        const literal = (attr: string) => {
          const init = attrs.get(attr)?.initializer;
          return init && ts.isStringLiteral(init) ? init.text : undefined;
        };
        const className = attrs.get('className')?.initializer;
        const { line } = sf.getLineAndCharacterOfPosition(tag.getStart(sf));
        const relative = path.relative(app, file).split(path.sep).join('/');
        const markers = labels[relative];
        const contents = markers && ts.isJsxElement(tag.parent) ? stringsIn(tag.parent) : [];
        const usage: CardUsage = {
          label: markers?.find((key) => contents.includes(key)),
          where: `${path.relative(app, file)}:${line + 1}`,
          base: [],
          extra: className ? stringsIn(className).join(' ').split(/\s+/).filter(Boolean) : [],
          inline: new Set<Prop>(),
        };
        // A TintedCard has no colors of its own: it is only checked for colors the theme lacks.
        if (name === 'Card') {
          const forceDarkInit = attrs.get('forceDark')?.initializer;
          const forceDark = attrs.has('forceDark') && forceDarkInit?.getText(sf) !== '{false}';
          const theme = literal('theme') ?? 'auto';
          const variant = literal('variant') ?? 'elevated';
          const isLight = theme === 'light';
          const inlineStyle = !isLight && (forceDark || theme === 'dark') ? card.forceDark[variant] ?? '' : '';
          usage.base = (isLight ? `${card.light} rounded-2xl` : card.variants[variant] ?? '').split(/\s+/).filter(Boolean);
          if (/backgroundColor/.test(inlineStyle)) usage.inline.add('bg');
          if (/borderColor/.test(inlineStyle)) usage.inline.add('border');
        }
        usages.push(usage);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return usages;
}

interface ColorRule {
  props: Set<Prop>;
  dark: boolean;
  important: boolean;
  /** NativeWind's tie-break after specificity: [class count, stylesheet order]. */
  rank: [number, number];
}

async function compile(tailwindConfig: Config, classes: string[]) {
  const config = { ...tailwindConfig, content: [{ raw: classes.join(' '), extension: 'html' }] };
  const { css, root } = await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from: undefined });
  // The class each rule belongs to: `.dark\:bg-error\/20:is(.dark *)` → dark:bg-error/20.
  const generated = new Set<string>();
  root.walkRules((rule) => {
    const name = rule.selector.match(/^\.((?:\\.|[\w-])+)/)?.[1];
    if (name) generated.add(name.replace(/\\(.)/g, '$1'));
  });
  const rules = cssToReactNativeRuntime(css, {}).rules ?? {};
  const colorRule = (c: string): ColorRule | null => {
    const important = rules[c]?.i?.[0];
    const rule = important ?? rules[c]?.n?.[0];
    if (!rule) return null;
    const declarations = JSON.stringify(rule.d ?? []);
    const props = new Set<Prop>();
    if (/"backgroundColor"/.test(declarations)) props.add('bg');
    if (/"border(Top|Right|Bottom|Left)?Color"/.test(declarations)) props.add('border');
    if (!props.size) return null;
    return {
      props,
      important: !!important,
      dark: c.startsWith('dark:'),
      rank: [rule.s[1] ?? 0, rule.s[0] ?? 0],
    };
  };
  return { generated, colorRule };
}

function outranks(a: ColorRule, b: ColorRule) {
  if (a.important !== b.important) return a.important;
  return a.rank[0] !== b.rank[0] ? a.rank[0] > b.rank[0] : a.rank[1] > b.rank[1];
}

// bg-/border- classes that set a color, as opposed to width, style, position…
const COLOR_CLASS =
  /^(dark:)?!?(bg|border)-(?!opacity|gradient|none|cover|contain|center|fixed|local|scroll|repeat|no-repeat|clip|origin|blend|top|bottom|left|right|solid|dashed|dotted|double|hidden|collapse|separate|spacing|[xytrblse]-|\d)/;

export function cardTintSuite(app: string, darkSurfaces: CardLabels = {}) {
  const tailwindConfig = createRequire(import.meta.url)(path.join(app, 'tailwind.config.js')) as Config;
  describe('colors passed to <Card> through className', () => {
    // Compiles the className of every <Card> through NativeWind: about 4 s alone, past the 5 s
    // default when the suite shares a busy machine.
    it('are the colors that render', async () => {
      const usages = cardUsages(app, darkSurfaces);
      expect(usages.length).toBeGreaterThan(50); // the parser found the cards
      // The shared screens are in the scan: a wrong path there would pass unnoticed.
      const fleetFolder = path.relative(app, FLEET_SCREENS);
      expect(usages.filter((u) => u.where.startsWith(fleetFolder)).length).toBeGreaterThan(5);

      const { generated, colorRule } = await compile(tailwindConfig, [...new Set(usages.flatMap((u) => [...u.base, ...u.extra]))]);
      const problems: string[] = [];
      const inherited: string[] = [];
      for (const u of usages) {
        for (const c of u.extra) {
          if (COLOR_CLASS.test(c) && !generated.has(c)) problems.push(`${u.where}: ${c} is not defined by the theme`);
          const rule = colorRule(c);
          if (!rule) continue;
          for (const prop of rule.props) {
            for (const mode of ['light', 'dark'] as Mode[]) {
              if (rule.dark && mode === 'light') continue;
              // A light-only color yields to the caller's own dark: color.
              if (!rule.dark && mode === 'dark') {
                const callerDark = u.extra.map(colorRule).find((x) => x?.dark && x.props.has(prop));
                if (callerDark) {
                  if (outranks(rule, callerDark)) {
                    problems.push(`${u.where}: ${c} overrides the caller's dark ${prop} color`);
                  }
                  continue;
                }
              }
              if (!rule.important && u.inline.has(prop)) {
                problems.push(`${u.where}: ${c} (${mode}) loses to Card's inline forceDark style`);
                continue;
              }
              const rival = u.base
                .map((b) => ({ b, r: colorRule(b) }))
                .find(({ r }) => r && r.props.has(prop) && (mode === 'dark' || !r.dark) && outranks(r, rule));
              if (
                u.label && mode === 'dark' && prop === 'bg' &&
                c === 'bg-primary-50' && rival?.b === 'dark:bg-cuban-dark-elev1'
              ) {
                inherited.push(u.label);
                continue;
              }
              if (rival) problems.push(`${u.where}: ${c} (${mode}) loses to Card's ${rival.b}`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
      expect(inherited.sort()).toEqual(Object.values(darkSurfaces).flat().sort());
    }, 20_000);
  });
}
