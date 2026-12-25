// ============================================================
// The gray text and the orange text of the web read at WCAG AA (TG-57).
//
// Lighthouse found the tertiary text (subtitles, dates, breadcrumbs, the
// footer titles and the copyright) at 2.5-3.36:1, below the 4.5:1 that small
// text needs. This reads the theme tokens from globals.css and checks the
// secondary and tertiary text against every background of the same theme, in
// the light theme, the dark theme and the system-dark fallback.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tricigo/api', () => ({ useFeatureFlag: () => true }));

import { WebFooter } from '../app/web-footer';
import { MAP_THEME_CSS } from '../lib/map/theme';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8');

/** The custom properties declared in the first block that starts with `selector {`. */
function tokens(selector: string): Record<string, string> {
  const start = CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)) out[m[1]!] = m[2]!.toLowerCase();
  return out;
}

/** Every custom property of that block with its raw value: sizes and gradients too. */
function rawTokens(selector: string): Record<string, string> {
  const start = CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

function luminance(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const BACKGROUNDS = ['--bg', '--bg-light', '--bg-page', '--bg-card', '--bg-hover'];
const LIGHT = tokens(':root');
const DARK = tokens('[data-theme="dark"]');
const SYSTEM_DARK = tokens(':root:not([data-theme="light"]):not([data-theme="dark"])');

/** These tests read every CSS rule and every page: 34 s in a busy CI on 2026-12-24, and more with each new page. */
const SLOW_TEST_MS = 120_000;

describe('gray text contrast (TG-57)', () => {
  it.each([
    ['light', LIGHT],
    ['dark', DARK],
    ['system dark', SYSTEM_DARK],
  ])('%s: secondary and tertiary text reach 4.5:1 on every background', (_name, theme) => {
    for (const text of ['--text-secondary', '--text-tertiary']) {
      for (const bg of BACKGROUNDS) {
        expect(theme[text], `${text}`).toBeDefined();
        expect(theme[bg], `${bg}`).toBeDefined();
        const ratio = contrast(theme[text]!, theme[bg]!);
        expect(ratio, `${text} ${theme[text]} on ${bg} ${theme[bg]}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('light: the tertiary text also reaches 4.5:1 on --border-light, used as a background', () => {
    expect(contrast(LIGHT['--text-tertiary']!, LIGHT['--border-light']!)).toBeGreaterThanOrEqual(4.5);
  });

  it('the system-dark fallback uses the same grays as the dark theme', () => {
    expect(SYSTEM_DARK['--text-tertiary']).toBe(DARK['--text-tertiary']);
    expect(SYSTEM_DARK['--text-secondary']).toBe(DARK['--text-secondary']);
  });

  it('dark: a switch that is off stands out from the card, and its white knob from it (TG-125)', () => {
    for (const theme of [DARK, SYSTEM_DARK]) {
      expect(contrast(theme['--switch-off']!, theme['--bg-card']!)).toBeGreaterThanOrEqual(3);
      expect(contrast(theme['--switch-off']!, '#ffffff')).toBeGreaterThanOrEqual(3);
    }
  });

  it('the footer legal line is not faded below the tertiary color', () => {
    const html = renderToString(React.createElement(WebFooter));
    const line = html.match(/<div class="footer-copy" style="([^"]*)">TriciGo es un servicio operado/);
    expect(line, 'footer legal line').not.toBeNull();
    expect(line![1]).not.toMatch(/opacity/);
  });
});

/** A tint of `hex` at `alpha` over `bg`, as the browser paints rgba(...) on a background. */
function over(hex: string, alpha: number, bg: string): string {
  const parse = (h: string) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16));
  const [f, b] = [parse(hex), parse(bg)];
  return `#${f.map((c, i) => Math.round(alpha * c + (1 - alpha) * b[i]!).toString(16).padStart(2, '0')).join('')}`;
}

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

describe('orange text and orange buttons (TG-57)', () => {
  it.each([
    ['light', LIGHT],
    ['dark', DARK],
    ['system dark', SYSTEM_DARK],
  ])('%s: orange text reaches 4.5:1 on every background and on the orange tints', (_name, theme) => {
    const text = theme['--primary-text'];
    expect(text, '--primary-text').toBeDefined();
    const surfaces = BACKGROUNDS.map((bg) => theme[bg]!);
    const tints = ['--bg', '--bg-light', '--bg-card'].flatMap((bg) => [0.1, 0.2].map((a) => over(theme['--primary']!, a, theme[bg]!)));
    for (const bg of [...surfaces, ...tints]) {
      expect(contrast(text!, bg), `--primary-text ${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([
    ['light', LIGHT],
    ['dark', DARK],
    ['system dark', SYSTEM_DARK],
  ])('%s: the text on an orange button reaches 4.5:1, also on hover', (_name, theme) => {
    for (const fill of ['--primary', '--primary-dark']) {
      expect(contrast(theme['--on-primary']!, theme[fill]!), `--on-primary on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('orange text on a surface that stays white in every theme reaches 4.5:1, and no theme changes it', () => {
    expect(contrast(LIGHT['--primary-on-white']!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(DARK['--primary-on-white']).toBeUndefined();
    expect(SYSTEM_DARK['--primary-on-white']).toBeUndefined();
  });

  it('the brand orange reaches the 3:1 of large text on every background, for --primary-display', () => {
    expect(CSS).toMatch(/--primary-display:\s*var\(--primary\);/);
    for (const theme of [LIGHT, DARK, SYSTEM_DARK]) {
      for (const bg of BACKGROUNDS) {
        expect(contrast(theme['--primary']!, theme[bg]!), `--primary on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the brand orange itself does not change', () => {
    expect(LIGHT['--primary']).toBe('#ff4d00');
    expect(DARK['--primary']).toBe('#ff6d38');
    expect(SYSTEM_DARK['--primary-text']).toBe(DARK['--primary-text']);
  });

  it('no text in the web uses the brand orange as its color', () => {
    // Every `color` of the source: style objects (also with a fallback, `var(--primary, #FF4D00)`,
    // and orange literals), DOM style strings, style assignments and the CSS files.
    expect(orangeTextColors()).toEqual([]);
    // The first test to parse every source file and the CSS: 0.4 s alone; in the CI, where the
    // web's 80 test files run at once, it went past the default 5 s.
  }, SLOW_TEST_MS);

  it('no orange fill has a text color under 4.5:1, in any branch of a condition', () => {
    // Fills and colors that depend on a condition are evaluated branch by branch, and a fill
    // with a fallback (`var(--primary, #FF4D00)`) or a gradient counts as orange.
    const offenders = orangeFillTextColors();
    for (const rule of ['.btn-primary-solid', '.btn-primary']) {
      const body = CSS.slice(CSS.indexOf(`${rule} {`), CSS.indexOf('}', CSS.indexOf(`${rule} {`)));
      if (!/color:\s*var\(--on-primary\)/.test(body)) offenders.push(`globals.css ${rule}`);
    }
    expect(offenders).toEqual([]);
  }, SLOW_TEST_MS);
});

// ------------------------------------------------------------
// Which rule wins on an orange fill, also with the mouse over it (TG-57).
//
// `.rides-filter-tab:hover` (0,2,0) beat `.rides-filter-tab--active` (0,1,0) and
// painted the orange --primary-text on the tab, then orange: Chrome measured 1.85:1 in
// the light theme and 1:1 in the dark one. jsdom cannot hover an element, so the
// cascade is resolved here: every rule of globals.css whose @media applies and
// whose selector matches the element (the state pseudo-classes mapped to marker
// classes), ordered by !important, specificity and position, as the browser does.
// ------------------------------------------------------------

type State = 'hover' | 'focus' | 'focus-visible' | 'active';
interface Env {
  name: string;
  theme: 'light' | 'dark' | null;
  prefersDark: boolean;
  width: number;
}

const STATE_PSEUDO = /:(hover|focus-visible|focus-within|focus|active)(?![\w-])/g;
const PSEUDO_ELEMENT = /::|:(before|after|first-line|first-letter|placeholder|selection|marker)(?![\w-])/;

/** Splits on the commas that are not inside parentheses. */
function splitSelectors(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (text[i] === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

/** CSS specificity as one number: ids × 1e6 + classes/attributes/pseudo-classes × 1e3 + types. */
function specificity(selector: string): number {
  let ids = 0;
  let classes = 0;
  let types = 0;
  let rest = selector.replace(/:(not|is|has|where)\(([^()]*)\)/g, (_m, fn: string, inner: string) => {
    if (fn === 'where') return '';
    const best = Math.max(...splitSelectors(inner).map(specificity));
    ids += Math.floor(best / 1e6);
    classes += Math.floor(best / 1e3) % 1e3;
    types += best % 1e3;
    return '';
  });
  rest = rest.replace(/#[\w-]+/g, () => (ids++, ''));
  rest = rest.replace(/\[[^\]]*\]|\.[\w-]+|:[\w-]+(\([^)]*\))?/g, () => (classes++, ''));
  for (const part of rest.split(/[\s>+~]+/)) if (/^[a-z][\w-]*$/i.test(part)) types++;
  return ids * 1e6 + classes * 1e3 + types;
}

/** Whether a @media condition applies in `env`. A feature the test does not model counts as applying. */
function mediaApplies(text: string, env: Env): boolean {
  return splitSelectors(text).some((query) => {
    if (/^\s*print\b/i.test(query)) return false;
    return [...query.matchAll(/\(([^)]+)\)/g)].every(([, feature]) => {
      const [key, value = ''] = feature!.split(':').map((s) => s.trim().toLowerCase());
      if (key === 'prefers-color-scheme') return (value === 'dark') === env.prefersDark;
      if (key === 'prefers-reduced-motion') return value === 'no-preference';
      if (key === 'max-width') return env.width <= parseFloat(value);
      if (key === 'min-width') return env.width >= parseFloat(value);
      return true;
    });
  });
}

const unmatchable = new Set<string>();

interface StyleRule {
  /** The @media conditions the rule sits in, outermost first. */
  media: string[];
  /** Its selectors without pseudo-elements, the state pseudo-classes mapped to `data-state-*`. */
  selectors: Array<{ text: string; marked: string; spec: number }>;
  declarations: Record<string, { value: string; important: boolean }>;
}

let STYLE_RULES: StyleRule[] | undefined;

/**
 * Every CSS file of the web, globals.css first: the track pages load track.css after it.
 * Its classes are only used on those pages, so one cascade over all of them is safe.
 */
const ALL_CSS = [CSS, ...sourceFiles(SRC).filter((p) => p.endsWith('.css') && !p.endsWith('globals.css')).map((p) => readFileSync(p, 'utf8'))].join('\n');

/** The style rules of the web's CSS files in source order, parsed once by jsdom. */
function styleRules(): StyleRule[] {
  if (STYLE_RULES) return STYLE_RULES;
  const style = document.createElement('style');
  // jsdom drops a font-size it cannot parse, clamp() included; a custom property keeps it as written.
  style.textContent = ALL_CSS.replace(/([{;]\s*)font-size(\s*:)/g, '$1--raw-font-size$2');
  document.head.appendChild(style);
  const out: StyleRule[] = [];
  const walk = (list: CSSRule[], media: string[]) => {
    for (const rule of list) {
      if (rule instanceof CSSMediaRule) walk([...rule.cssRules], [...media, rule.media.mediaText]);
      if (!(rule instanceof CSSStyleRule)) continue;
      const declarations: StyleRule['declarations'] = {};
      for (let i = 0; i < rule.style.length; i++) {
        const prop = rule.style[i]!;
        declarations[prop] = { value: rule.style.getPropertyValue(prop).trim(), important: !!rule.style.getPropertyPriority(prop) };
      }
      const selectors = splitSelectors(rule.selectorText)
        .filter((selector) => !PSEUDO_ELEMENT.test(selector))
        .map((selector) => ({
          text: selector,
          marked: selector.replace(STATE_PSEUDO, (_m, state: string) => `[data-state-${state}]`),
          spec: specificity(selector),
        }));
      out.push({ media, selectors, declarations });
    }
  };
  walk([...style.sheet!.cssRules], []);
  style.remove();
  // Every selector is tried once here, so cascaded() can skip the rules that do not set what it asks for.
  const probe = document.createElement('div');
  for (const { marked } of out.flatMap((rule) => rule.selectors)) {
    try {
      probe.matches(marked);
    } catch {
      unmatchable.add(marked);
    }
  }
  STYLE_RULES = out;
  return out;
}

/**
 * The value of the winning declaration of any of `props` for `el`, as the web's CSS
 * cascades it. A state pseudo-class matches through the `data-state-*` marks of mount().
 */
function cascaded(el: Element, props: string[], env: Env): string | undefined {
  let best: { value: string; important: number; spec: number; order: number } | undefined;
  styleRules().forEach((rule, order) => {
    // Matching is the slow part, so it is only done for a rule that sets one of `props`: a rule
    // that does not cannot win. Trying all of them took 28 s of the 30 s limit on the CI.
    if (!props.some((prop) => rule.declarations[prop]?.value)) return;
    if (!rule.media.every((text) => mediaApplies(text, env))) return;
    let spec = -1;
    for (const { marked, spec: s } of rule.selectors) {
      if (unmatchable.has(marked)) continue;
      if (el.matches(marked)) spec = Math.max(spec, s);
    }
    if (spec < 0) return;
    for (const prop of props) {
      const declaration = rule.declarations[prop];
      if (!declaration?.value) continue;
      const important = declaration.important ? 1 : 0;
      const wins =
        !best ||
        important > best.important ||
        (important === best.important && (spec > best.spec || (spec === best.spec && order >= best.order)));
      if (wins) best = { value: declaration.value, important, spec, order };
    }
  });
  return best?.value;
}

const ENVS: Env[] = [
  { name: 'light', theme: 'light', prefersDark: false, width: 1280 },
  { name: 'light on a dark system', theme: 'light', prefersDark: true, width: 375 },
  { name: 'dark', theme: 'dark', prefersDark: false, width: 1280 },
  { name: 'dark on a phone', theme: 'dark', prefersDark: true, width: 375 },
  { name: 'system dark', theme: null, prefersDark: true, width: 1280 },
];

function themeTokens(env: Env): Record<string, string> {
  if (env.theme === 'dark') return { ...LIGHT, ...DARK };
  if (env.theme === null && env.prefersDark) return { ...LIGHT, ...SYSTEM_DARK };
  return LIGHT;
}

/** A color value of globals.css as a hex: `var(--x)` from the theme, or a hex literal. */
function resolveColor(value: string | undefined, theme: Record<string, string>): string | undefined {
  if (!value) return undefined;
  const v = value.match(/^var\((--[\w-]+)\s*(?:,[^)]*)?\)$/);
  if (v) return theme[v[1]!];
  return /^#[0-9a-f]{3,6}$/i.test(value) ? value.toLowerCase() : undefined;
}

/**
 * Mounts `html` in the theme of `env` and marks `target` with its states. The mouse
 * over an element is also over its ancestors, so :hover and :active mark them too,
 * and :focus-within marks the focused element and its ancestors.
 */
function mount(html: string, target: string, env: Env, states: State[] = []): Element {
  if (env.theme) document.documentElement.setAttribute('data-theme', env.theme);
  else document.documentElement.removeAttribute('data-theme');
  document.body.innerHTML = html;
  const el = document.body.querySelector(target)!;
  for (const state of states) {
    el.setAttribute(`data-state-${state}`, '');
    const inherited = state === 'hover' || state === 'active' ? state : state === 'focus' ? 'focus-within' : null;
    if (!inherited) continue;
    for (let node: Element | null = el; node; node = node.parentElement) node.setAttribute(`data-state-${inherited}`, '');
  }
  return el;
}

const ACTIVE_TAB =
  '<div class="rides-filter-tabs"><button class="rides-filter-tab rides-filter-tab--active" aria-pressed="true">Todos</button></div>';
const INACTIVE_TAB =
  '<div class="rides-filter-tabs"><button class="rides-filter-tab" aria-pressed="false">Completados</button></div>';

const ORANGE_FILLS: Array<[string, string, string]> = [
  ['.btn-primary', '<a class="btn-primary" href="/book">Pedir viaje</a>', '.btn-primary'],
  ['.btn-primary-solid', '<button class="btn-base btn-primary-solid">Continuar</button>', '.btn-primary-solid'],
];
const STATES: State[][] = [[], ['hover'], ['focus', 'focus-visible'], ['hover', 'active']];

describe('the text on an orange fill keeps its color in every state (TG-57)', () => {
  it.each(ORANGE_FILLS)('%s reaches 4.5:1 at rest, on hover, on focus and when pressed', (_name, html, target) => {
    const failures: string[] = [];
    for (const env of ENVS) {
      const theme = themeTokens(env);
      for (const states of STATES) {
        const el = mount(html, target, env, states);
        const colorValue = cascaded(el, ['color'], env);
        const fillValue = cascaded(el, ['background', 'background-color'], env);
        const [color, fill] = [resolveColor(colorValue, theme), resolveColor(fillValue, theme)];
        const where = `${env.name}, ${states.join('+') || 'rest'}: ${colorValue} on ${fillValue}`;
        if (!color || !fill) failures.push(`${where} does not resolve to two colors`);
        else if (contrast(color, fill) < 4.5) failures.push(`${where} = ${contrast(color, fill).toFixed(2)}:1`);
      }
    }
    expect(failures).toEqual([]);
    expect([...unmatchable]).toEqual([]);
    // About 100 ms here, the first one parsing globals.css; the CI runs the web's 80 test files
    // at once, and 5 s was not enough there for the first version, which parsed it 40 times.
  }, SLOW_TEST_MS);

  it('the chosen tab keeps its text in every state, and one that is not chosen turns orange on hover', () => {
    for (const env of ENVS) {
      for (const states of STATES) {
        expect(cascaded(mount(ACTIVE_TAB, '.rides-filter-tab--active', env, states), ['color'], env), env.name).toBe('var(--text-primary)');
      }
      expect(cascaded(mount(INACTIVE_TAB, '.rides-filter-tab', env, ['hover']), ['color'], env), env.name).toBe('var(--primary-text)');
      expect(cascaded(mount(INACTIVE_TAB, '.rides-filter-tab', env), ['color'], env), env.name).toBe('var(--text-secondary)');
    }
  });
});

// ------------------------------------------------------------
// Every orange of the source, wherever its color is written (TG-57, second round).
//
// The first checks read `var(--primary)` and `{{ … }}` style blocks with regexes, and
// four forms got past them: a fallback (`var(--primary, #FF4D00)`, white text on the
// "Sí, lo veo" button of /track), a style object returned by a function (the login and
// verify-phone buttons), a branch of a condition (`color: enabled ? 'white' : …`) and a
// gradient (`linear-gradient(135deg, var(--primary), #FB923C)`, cut at its first comma).
// So the source is parsed with TypeScript: every style object, every DOM style string
// (`style="…"`, `el.style.cssText`), every `el.style.x = …` of a handler and every rule
// of the CSS files. A value that depends on conditions is evaluated for every
// combination of them, and a color is resolved in each theme, fallbacks and gradients
// included.
// ------------------------------------------------------------

interface Stop {
  hex: string;
  alpha: number;
}

/** The colors of the maps, in a <style> of their own (lib/map/theme.ts, TG-8). */
function mapTokens(theme: 'light' | 'dark'): Record<string, string> {
  const block = MAP_THEME_CSS.split('[data-theme="dark"]')[theme === 'dark' ? 1 : 0]!;
  return Object.fromEntries([...block.matchAll(/(--map-[\w-]+):([^;}]+)/g)].map((m) => [m[1]!, m[2]!]));
}

const LIGHT_RAW = { ...rawTokens(':root'), ...mapTokens('light') };
const THEMES: Array<[string, Record<string, string>]> = [
  ['light', LIGHT_RAW],
  ['dark', { ...LIGHT_RAW, ...rawTokens('[data-theme="dark"]'), ...mapTokens('dark') }],
  ['system dark', { ...LIGHT_RAW, ...rawTokens(':root:not([data-theme="light"]):not([data-theme="dark"])') }],
];

function hexStop(value: string): Stop {
  let h = value.replace('#', '').toLowerCase();
  if (h.length <= 4) h = h.split('').map((c) => c + c).join('');
  return { hex: `#${h.slice(0, 6)}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 };
}

/**
 * The colors a CSS value paints, resolved in `theme`: one stop for a color, every stop of
 * a gradient, none for `transparent`. Undefined when it cannot be known (`inherit`, an
 * unknown variable, a value built at run time).
 */
function colorStops(value: string | undefined, theme: Record<string, string>, depth = 0): Stop[] | undefined {
  if (value === undefined || depth > 10) return undefined;
  const v = value.replace(/!important/i, '').trim();
  if (/^(transparent|none)$/i.test(v)) return [];
  if (/^white$/i.test(v)) return [{ hex: '#ffffff', alpha: 1 }];
  if (/^black$/i.test(v)) return [{ hex: '#000000', alpha: 1 }];
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return [hexStop(v)];
  const fn = v.match(/^([a-z-]+)\(([\s\S]*)\)$/i);
  if (!fn) return undefined;
  const [, name, body] = fn as unknown as [string, string, string];
  const args = splitSelectors(body);
  if (name === 'var') {
    const own = theme[args[0]!];
    if (own !== undefined) return colorStops(own, theme, depth + 1);
    return args.length > 1 ? colorStops(args.slice(1).join(', '), theme, depth + 1) : undefined;
  }
  if (name === 'rgb' || name === 'rgba') {
    const n = body.split(/[\s,/]+/).filter(Boolean).map(Number);
    if (n.length < 3 || n.some(Number.isNaN)) return undefined;
    const hex = `#${n.slice(0, 3).map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
    return [{ hex, alpha: n[3] ?? 1 }];
  }
  if (/gradient$/i.test(name)) {
    const out: Stop[] = [];
    for (const part of args) {
      if (/^(to\s|-?[\d.]+(deg|turn|rad)|circle|ellipse|closest|farthest|at\s)/i.test(part)) continue;
      const color = part.replace(/(\s+-?[\d.]+(%|px|rem|em)?)+$/, '').trim();
      const stops = colorStops(color, theme, depth + 1);
      if (!stops) return undefined;
      out.push(...stops);
    }
    return out;
  }
  return undefined;
}

/** The brand orange family by hue (the tokens, #FB923C, #ea580c…), not amber nor red. */
function isOrange({ hex, alpha }: Stop): boolean {
  if (alpha < 0.5) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min || max !== r) return false;
  const hue = 60 * ((g - b) / (max - min));
  const light = (max + min) / 2;
  const sat = (max - min) / (1 - Math.abs(2 * light - 1));
  return hue >= 8 && hue <= 32 && sat >= 0.6 && light >= 0.25 && light <= 0.8;
}

/** The orange tokens a text may use; --primary-display only on large text (checked below). */
const ORANGE_TEXT_TOKENS = /var\(\s*--(primary-text|primary-on-white|on-primary|primary-display)\s*[,)]/;

// ---------- A value of the source, evaluated branch by branch ----------

type Source = { sf: ts.SourceFile; consts: Map<string, ts.Expression> };
type Value = ts.Expression | string;

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

const atomKey = (e: ts.Expression, src: Source) => e.getText(src.sf).replace(/\s+/g, ' ');

/** The conditions a value depends on. */
function atoms(value: Value | undefined, src: Source, out: Set<string>, seen = new Set<ts.Node>()): Set<string> {
  if (!value || typeof value === 'string' || seen.has(value)) return out;
  seen.add(value);
  const e = unwrap(value);
  const condition = (c: ts.Expression): void => {
    c = unwrap(c);
    if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken) return condition(c.operand);
    if (ts.isBinaryExpression(c) && (c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || c.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      condition(c.left);
      condition(c.right);
      return;
    }
    if (c.kind === ts.SyntaxKind.TrueKeyword || c.kind === ts.SyntaxKind.FalseKeyword) return;
    out.add(atomKey(c, src));
  };
  if (ts.isConditionalExpression(e)) {
    condition(e.condition);
    atoms(e.whenTrue, src, out, seen);
    atoms(e.whenFalse, src, out, seen);
  } else if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
    if (evaluate(e.left, new Map(), src) === undefined) condition(e.left);
    atoms(e.left, src, out, seen);
    atoms(e.right, src, out, seen);
  } else if (ts.isIdentifier(e) && src.consts.has(e.text)) {
    atoms(src.consts.get(e.text), src, out, seen);
  } else if (ts.isTemplateExpression(e)) {
    for (const span of e.templateSpans) atoms(span.expression, src, out, seen);
  }
  return out;
}

function truth(c: ts.Expression, env: Map<string, boolean>, src: Source): boolean {
  c = unwrap(c);
  if (ts.isPrefixUnaryExpression(c) && c.operator === ts.SyntaxKind.ExclamationToken) return !truth(c.operand, env, src);
  if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return truth(c.left, env, src) && truth(c.right, env, src);
  if (ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.BarBarToken) return truth(c.left, env, src) || truth(c.right, env, src);
  if (c.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (c.kind === ts.SyntaxKind.FalseKeyword) return false;
  return env.get(atomKey(c, src)) ?? false;
}

/** The text of a value under one combination of its conditions; undefined when unknown. */
function evaluate(value: Value | undefined, env: Map<string, boolean>, src: Source, depth = 0): string | undefined {
  if (value === undefined || depth > 10) return undefined;
  if (typeof value === 'string') return value;
  const e = unwrap(value);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  if (ts.isNumericLiteral(e)) return e.text;
  if (ts.isConditionalExpression(e)) return evaluate(truth(e.condition, env, src) ? e.whenTrue : e.whenFalse, env, src, depth + 1);
  if (ts.isIdentifier(e)) return evaluate(src.consts.get(e.text), env, src, depth + 1);
  if (ts.isTemplateExpression(e)) {
    let text = e.head.text;
    for (const span of e.templateSpans) {
      const part = evaluate(span.expression, env, src, depth + 1);
      if (part === undefined) return undefined;
      text += part + span.literal.text;
    }
    return text;
  }
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) {
      const [l, r] = [evaluate(e.left, env, src, depth + 1), evaluate(e.right, env, src, depth + 1)];
      return l === undefined || r === undefined ? undefined : l + r;
    }
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      const left = evaluate(e.left, env, src, depth + 1);
      const leftTrue = left !== undefined ? left !== '' : truth(e.left, env, src);
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return leftTrue ? evaluate(e.right, env, src, depth + 1) : left;
      return leftTrue ? left : evaluate(e.right, env, src, depth + 1);
    }
  }
  return undefined;
}

/** Every combination of the conditions of `values`. */
function combinations(values: Array<Value | undefined>, src: Source): Array<Map<string, boolean>> {
  const keys = [...values.reduce((set, v) => atoms(v, src, set), new Set<string>())];
  if (keys.length > 12) throw new Error(`too many conditions: ${keys.join(' | ')}`);
  return Array.from({ length: 2 ** keys.length }, (_, mask) => new Map(keys.map((k, i) => [k, !!(mask & (1 << i))])));
}

// ---------- Where a fill and a text color are written ----------

interface Decl {
  where: string;
  src: Source;
  fill?: Value;
  color?: Value;
  /** The JSX element whose `style` this is, for the text it holds and the size it draws at. */
  jsx?: ts.JsxOpeningLikeElement;
}

const declOf = (props: Record<string, Value>) => ({
  fill: props['background'] ?? props['backgroundImage'] ?? props['background-image'] ?? props['backgroundColor'] ?? props['background-color'],
  color: props['color'],
});

/** The declarations of a CSS declaration list (`a: b; c: d`), with names as written. */
function declarationList(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

/** The JSX element whose `style={…}` holds `node`, through parentheses and conditions. */
function styleOwner(node: ts.Node): ts.JsxOpeningLikeElement | undefined {
  let n = node.parent;
  while (n && (ts.isParenthesizedExpression(n) || ts.isConditionalExpression(n) || ts.isAsExpression(n))) n = n.parent;
  if (!n || !ts.isJsxExpression(n) || !ts.isJsxAttribute(n.parent) || n.parent.name.getText() !== 'style') return undefined;
  return n.parent.parent.parent as ts.JsxOpeningLikeElement;
}

/** Files that draw an image (the share cards of next/og), not a page: their text is pixels. */
const isImageFile = (text: string) => /from ['"]next\/og['"]/.test(text);

let DECLS: Decl[] | undefined;

/** Every place of the web's TS and TSX that sets a fill or a text color. */
function sourceDecls(): Decl[] {
  if (DECLS) return DECLS;
  const out: Decl[] = [];
  for (const path of sourceFiles(SRC).filter((p) => /\.tsx?$/.test(p))) {
    const text = readFileSync(path, 'utf8');
    if (isImageFile(text)) continue;
    const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const consts = new Map<string, ts.Expression>();
    const src: Source = { sf, consts };
    const at = (node: ts.Node) => `${path.slice(SRC.length)}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`;
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isVariableDeclarationList(node.parent) && node.parent.flags & ts.NodeFlags.Const) {
        consts.set(node.name.text, node.initializer);
      }
      // A style object: not the options of a constructor (`new mapboxgl.Marker({ color })`).
      if (ts.isObjectLiteralExpression(node) && !(node.parent && ts.isNewExpression(node.parent))) {
        const props: Record<string, Value> = {};
        for (const p of node.properties) {
          if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) props[p.name.text] = p.initializer;
        }
        const { fill, color } = declOf(props);
        if (fill || color) out.push({ where: at(node), src, fill, color, jsx: styleOwner(node) });
      }
      // `el.style.x = …` in a handler: the assignments of one function body go together.
      if (ts.isFunctionLike(node) && 'body' in node && node.body) {
        const props: Record<string, Value> = {};
        const collect = (n: ts.Node) => {
          if (n !== node.body && ts.isFunctionLike(n)) return;
          if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left)) {
            const target = n.left.expression;
            if (ts.isPropertyAccessExpression(target) && target.name.text === 'style') props[n.left.name.text] = n.right;
            if (n.left.name.text === 'cssText') {
              const css = evaluate(n.right, new Map(), src);
              if (css !== undefined) out.push({ where: at(n), src, ...declOf(declarationList(css)) });
            }
          }
          ts.forEachChild(n, collect);
        };
        collect(node.body as ts.Node);
        const { fill, color } = declOf(props);
        if (fill || color) out.push({ where: at(node), src, fill, color });
      }
      // `style="…"` inside an HTML string (map markers built with innerHTML).
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
        const html = ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('\u0000') : node.text;
        for (const m of html.matchAll(/style\s*=\s*"([^"]*)"|style\s*=\s*'([^']*)'/g)) {
          const { fill, color } = declOf(declarationList(m[1] ?? m[2]!));
          if (fill || color) out.push({ where: at(node), src, fill, color });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  DECLS = out;
  return out;
}

/** Whether a JSX child can be text: a string, a call, a variable. Not an element nor null. */
function mayBeText(e: ts.Expression | undefined): boolean {
  if (!e) return false;
  e = unwrap(e);
  if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) return false;
  if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return mayBeText(e.right);
  if (ts.isConditionalExpression(e)) return mayBeText(e.whenTrue) || mayBeText(e.whenFalse);
  return true;
}

/** Whether text is painted on this element's own fill: its children, and theirs without a fill of their own. */
function holdsText(opening: ts.JsxOpeningLikeElement): boolean {
  if (ts.isJsxSelfClosingElement(opening)) return false;
  const walk = (children: ts.NodeArray<ts.JsxChild>): boolean =>
    children.some((child) => {
      if (ts.isJsxText(child)) return child.text.trim() !== '';
      if (ts.isJsxExpression(child)) return mayBeText(child.expression);
      if (ts.isJsxElement(child)) {
        const style = child.openingElement.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'style');
        if (style && /background/.test(style.getText())) return false;
        return walk(child.children);
      }
      return false;
    });
  return walk((opening.parent as ts.JsxElement).children);
}

/** `text` drawn on `fill` reaches 4.5:1 in `theme`: every stop of the fill, alpha composed. */
function textOnFill(color: string, fill: Stop[], theme: Record<string, string>): string | undefined {
  const text = colorStops(color, theme);
  if (!text || text.length !== 1) return `${color} does not resolve to a color`;
  for (const stop of fill) {
    const bg = stop.alpha < 1 ? over(stop.hex, stop.alpha, colorStops('var(--bg)', theme)![0]!.hex) : stop.hex;
    const fg = text[0]!.alpha < 1 ? over(text[0]!.hex, text[0]!.alpha, bg) : text[0]!.hex;
    const ratio = contrast(fg, bg);
    if (ratio < 4.5) return `${color} on ${bg} = ${ratio.toFixed(2)}:1`;
  }
  return undefined;
}

/** Every fill of the source that is orange in some branch and theme, with a text color under 4.5:1. */
function orangeFillTextColors(): string[] {
  const offenders = new Set<string>();
  for (const decl of sourceDecls()) {
    if (!decl.fill) continue;
    for (const env of combinations([decl.fill, decl.color], decl.src)) {
      const fillValue = evaluate(decl.fill, env, decl.src);
      const colorValue = evaluate(decl.color, env, decl.src);
      for (const [themeName, theme] of THEMES) {
        const fill = colorStops(fillValue, theme);
        if (!fill?.some(isOrange)) continue;
        if (decl.color === undefined) {
          if (decl.jsx && holdsText(decl.jsx)) offenders.add(`${decl.where} (${themeName}): text on ${fillValue} with no color of its own`);
          continue;
        }
        const problem = colorValue === undefined ? `${decl.color && typeof decl.color !== 'string' ? decl.color.getText(decl.src.sf) : decl.color} cannot be resolved` : textOnFill(colorValue, fill, theme);
        if (problem) offenders.add(`${decl.where} (${themeName}): ${problem}`);
      }
    }
  }
  return [...offenders];
}

/** The saturated red, green and amber fills of buttons, including literals and tokens. */
function isStatusButtonFill({ hex, alpha }: Stop): boolean {
  if (alpha < 0.5) return false; // Disabled translucent fills are exempt from WCAG text contrast.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return (r > g * 1.4 && r > b * 1.4) || (g > r * 1.4 && g > b * 1.2);
}

describe('amber, red and green button text (TG-166)', () => {
  it('inline buttons and action links reach 4.5:1 in every theme and conditional branch', () => {
    const failures: string[] = [];
    const seen = new Set<string>();
    for (const decl of sourceDecls()) {
      if (!decl.jsx || !['button', 'a'].includes(decl.jsx.tagName.getText(decl.src.sf)) || !decl.fill) continue;
      for (const env of combinations([decl.fill, decl.color], decl.src)) {
        const fillValue = evaluate(decl.fill, env, decl.src);
        const color = evaluate(decl.color, env, decl.src);
        for (const [themeName, theme] of THEMES) {
          const fill = colorStops(fillValue, theme);
          if (!fill?.some(isStatusButtonFill)) continue;
          seen.add(decl.where);
          const problem = color === undefined ? 'text color cannot be resolved' : textOnFill(color, fill, theme);
          if (problem) failures.push(`${decl.where} (${themeName}): ${problem}`);
        }
      }
    }
    expect(failures).toEqual([]);
    expect(seen.size).toBeGreaterThanOrEqual(7);
  });

  it.each([
    ['WhatsApp', '<a class="track-action-btn track-action-btn--whatsapp">Contactar</a>', '.track-action-btn'],
    ['logout hover', '<button class="profile-logout-btn">Cerrar sesión</button>', '.profile-logout-btn'],
  ])('%s reaches 4.5:1 in every filled CSS state and theme', (_name, html, target) => {
    const failures: string[] = [];
    for (const env of ENVS) {
      const theme = THEMES.find(([name]) => name === (env.theme ?? 'system dark'))![1];
      for (const states of STATES) {
        const el = mount(html, target, env, states);
        const fill = colorStops(cascaded(el, ['background', 'background-color'], env), theme);
        if (!fill?.some(isStatusButtonFill)) continue;
        const color = cascaded(el, ['color'], env);
        const problem = color === undefined ? 'text color cannot be resolved' : textOnFill(color, fill, theme);
        if (problem) failures.push(`${env.name} ${states.join('+') || 'rest'}: ${problem}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

/**
 * The fill an element's text is painted on, from its own style up the JSX of its file: the
 * first element with an opaque fill (alpha 0.9 or more) in every branch. Undefined when it
 * is not known there (translucent, built at run time, or set by a CSS class or a parent).
 */
function backdrop(target: ts.JsxOpeningLikeElement, src: Source, theme: Record<string, string>): Stop[] | undefined {
  const chain: ts.JsxOpeningLikeElement[] = [target];
  for (let n: ts.Node | undefined = target.parent; n; n = n.parent) {
    if (ts.isJsxElement(n) && n.openingElement !== target) chain.push(n.openingElement);
  }
  for (const el of chain) {
    const style = el.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === 'style')?.initializer;
    const object = style && ts.isJsxExpression(style) && style.expression ? unwrap(style.expression) : undefined;
    if (!object || !ts.isObjectLiteralExpression(object)) continue;
    const props: Record<string, Value> = {};
    for (const p of object.properties) if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) props[p.name.text] = p.initializer;
    const { fill } = declOf(props);
    if (!fill) continue;
    const stops = combinations([fill], src).map((env) => colorStops(evaluate(fill, env, src), theme));
    if (stops.every((s) => s?.length === 0)) continue;
    if (stops.some((s) => !s?.length || s.some((stop) => stop.alpha < 0.9))) return undefined;
    return stops.flat() as Stop[];
  }
  return undefined;
}

/**
 * Every text color of the source and the CSS files that is an orange under 4.5:1 on white
 * (the brand orange and its tints) without one of the text tokens, unless the JSX of its
 * file paints it on a known opaque fill where it reaches 4.5:1 (an orange label on the
 * black of the photo cropper).
 */
function orangeTextColors(): string[] {
  const offenders = new Set<string>();
  const check = (where: string, value: string | undefined, jsx?: { el: ts.JsxOpeningLikeElement; src: Source }) => {
    if (value === undefined || ORANGE_TEXT_TOKENS.test(value)) return;
    for (const [themeName, theme] of THEMES) {
      // Not the dark amber of the warnings (#b45309, #92400e): 5:1 or more on white.
      const light = colorStops(value, theme)?.filter((stop) => isOrange(stop) && contrast(stop.hex, '#ffffff') < 4.5);
      if (!light?.length) continue;
      const fill = jsx && backdrop(jsx.el, jsx.src, theme);
      if (fill && !textOnFill(value, fill, theme)) continue;
      offenders.add(`${where}: color ${value} is orange in the ${themeName} theme`);
    }
  };
  for (const decl of sourceDecls()) {
    if (decl.color === undefined) continue;
    const jsx = decl.jsx && { el: decl.jsx, src: decl.src };
    for (const env of combinations([decl.color], decl.src)) check(decl.where, evaluate(decl.color, env, decl.src), jsx);
  }
  for (const rule of styleRules()) {
    const color = rule.declarations['color']?.value;
    if (color) check(rule.selectors.map((s) => s.text).join(', ') || '(pseudo-element)', color);
  }
  return [...offenders];
}

// ---------- The size --primary-display is drawn at (WCAG large text) ----------

/** The JSX elements from the outermost of the file down to `target`: tag, classes and inline font. */
function jsxChain(target: ts.JsxOpeningLikeElement, src: Source) {
  const chain: ts.JsxOpeningLikeElement[] = [target];
  for (let n: ts.Node | undefined = target.parent; n; n = n.parent) {
    if (ts.isJsxElement(n) && n.openingElement !== target) chain.push(n.openingElement);
  }
  chain.reverse();
  const attr = (el: ts.JsxOpeningLikeElement, name: string) =>
    el.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
  return chain.map((el) => {
    const name = el.tagName.getText();
    const tag = /^[a-z]/.test(name) ? name : name === 'Link' ? 'a' : 'div';
    const words: string[] = [];
    const collectWords = (n: ts.Node) => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) words.push(n.text);
      else if (ts.isTemplateExpression(n)) words.push(n.head.text, ...n.templateSpans.map((s) => s.literal.text));
      ts.forEachChild(n, collectWords);
    };
    const className = attr(el, 'className')?.initializer;
    if (className) collectWords(className);
    const style = attr(el, 'style')?.initializer;
    const object = style && ts.isJsxExpression(style) && style.expression && ts.isObjectLiteralExpression(unwrap(style.expression)) ? (unwrap(style.expression) as ts.ObjectLiteralExpression) : undefined;
    const props: Record<string, ts.Expression> = {};
    for (const p of object?.properties ?? []) {
      if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) props[p.name.text] = p.initializer;
    }
    const values = (key: string) => (props[key] ? combinations([props[key]], src).map((env) => evaluate(props[key], env, src)) : []);
    return {
      tag,
      classes: words.join(' ').split(/\s+/).filter((w) => /^[\w-]+$/.test(w)),
      fontSize: values('fontSize'),
      fontWeight: values('fontWeight'),
    };
  });
}

/** A font size in px, `parent` giving the parent's; undefined when it cannot be known. */
function toPx(value: string | undefined, parent: () => number | undefined, env: Env, theme: Record<string, string>, depth = 0): number | undefined {
  if (value === undefined || depth > 10) return undefined;
  const v = value.trim();
  const fn = v.match(/^([a-z-]+)\(([\s\S]*)\)$/i);
  if (fn) {
    const args = splitSelectors(fn[2]!);
    if (fn[1] === 'var') return toPx(theme[args[0]!] ?? (args.slice(1).join(', ') || undefined), parent, env, theme, depth + 1);
    const n = args.map((a) => toPx(a, parent, env, theme, depth + 1));
    if (n.some((x) => x === undefined)) return undefined;
    const [a, b, c] = n as number[];
    if (fn[1] === 'clamp') return Math.max(a!, Math.min(b!, c!));
    if (fn[1] === 'min') return Math.min(...(n as number[]));
    if (fn[1] === 'max') return Math.max(...(n as number[]));
    return undefined;
  }
  const m = v.match(/^(-?[\d.]+)(px|rem|em|%|vw)?$/);
  if (!m) return undefined;
  const n = parseFloat(m[1]!);
  switch (m[2]) {
    case 'rem':
      return n * 16;
    case 'em':
      return parent() === undefined ? undefined : n * parent()!;
    case '%':
      return parent() === undefined ? undefined : (n / 100) * parent()!;
    case 'vw':
      return (n / 100) * env.width;
    default:
      return n;
  }
}

const UA_SIZE: Record<string, string> = { h1: '2em', h2: '1.5em', h3: '1.17em', h4: '1em', h5: '0.83em', h6: '0.67em', small: '0.83em' };
const UA_BOLD = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'th']);

/**
 * The size and weight a JSX element draws its text at, in `env`: its inline style first,
 * then the CSS rules that match it and its ancestors (the cascade above), then the
 * browser's defaults for a heading, then the parent. Undefined size: nothing in the file
 * fixes it, so it depends on who renders the component.
 */
function drawnSize(target: ts.JsxOpeningLikeElement, src: Source, env: Env) {
  const chain = jsxChain(target, src);
  const theme = { ...THEMES[0]![1] };
  const html = chain.reduceRight(
    (inner, el, i) => `<${el.tag} class="${el.classes.join(' ')}" data-chain="${i}">${inner}</${el.tag}>`,
    '',
  );
  mount(html, `[data-chain="${chain.length - 1}"]`, env);
  const els = chain.map((_, i) => document.body.querySelector(`[data-chain="${i}"]`)!);
  const size = (i: number): number | undefined => {
    if (i < 0) return undefined;
    const declared = chain[i]!.fontSize.length ? chain[i]!.fontSize : [cascaded(els[i]!, ['--raw-font-size', 'font-size'], env) ?? UA_SIZE[chain[i]!.tag]];
    if (declared[0] === undefined || declared[0] === 'inherit') return size(i - 1);
    const px = declared.map((v) => toPx(v, () => size(i - 1), env, theme));
    return px.some((x) => x === undefined) ? undefined : Math.min(...(px as number[]));
  };
  const weight = (i: number): number => {
    if (i < 0) return 400;
    const declared = chain[i]!.fontWeight.length ? chain[i]!.fontWeight : [cascaded(els[i]!, ['font-weight'], env) ?? (UA_BOLD.has(chain[i]!.tag) ? '700' : undefined)];
    if (declared[0] === undefined || declared[0] === 'inherit') return weight(i - 1);
    return Math.min(...declared.map((v) => (v === 'bold' || v === 'bolder' ? 700 : v === 'normal' || v === undefined ? 400 : Number(v) || 400)));
  };
  return { px: size(chain.length - 1), weight: weight(chain.length - 1) };
}

/** WCAG large text: 24px, or 14pt (18.67px) and bold. */
const isLarge = (px: number, weight: number) => px >= 24 || (px >= 18.66 && weight >= 700);

describe('--primary-display is only on large text (TG-57, second round)', () => {
  it('every element with --primary-display draws its text at 24px, or at 18.66px and bold', () => {
    const offenders: string[] = [];
    let uses = 0;
    for (const decl of sourceDecls()) {
      if (decl.color === undefined) continue;
      const shown = combinations([decl.color], decl.src).some((env) => /--primary-display/.test(evaluate(decl.color, env, decl.src) ?? ''));
      if (!shown) continue;
      uses++;
      if (!decl.jsx) {
        offenders.push(`${decl.where}: --primary-display outside a JSX style, where its size cannot be checked`);
        continue;
      }
      for (const env of ENVS) {
        const { px, weight } = drawnSize(decl.jsx, decl.src, env);
        if (px === undefined) offenders.push(`${decl.where} (${env.name}): the file does not fix the size of this text`);
        else if (!isLarge(px, weight)) offenders.push(`${decl.where} (${env.name}): ${px}px, weight ${weight}`);
      }
    }
    // The CSS files and the HTML strings never use it: there its size is not checked.
    for (const rule of styleRules()) {
      for (const [prop, { value }] of Object.entries(rule.declarations)) {
        if (/--primary-display/.test(value)) offenders.push(`CSS ${rule.selectors.map((s) => s.text).join(', ')} { ${prop}: ${value} }`);
      }
    }
    expect(offenders).toEqual([]);
    expect(uses).toBeGreaterThan(0);
  }, SLOW_TEST_MS);

  it('the size check reads inline sizes, tokens, rem, clamp() and the CSS of a heading', () => {
    const sf = ts.createSourceFile(
      'probe.tsx',
      `const a = <div className="hero"><h1>x <span style={{ color: 'var(--primary-display)' }}>y</span></h1></div>;
       const b = <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 800 }}>x<span style={{ color: 'var(--primary-display)' }}>y</span></h2>;
       const c = <div style={{ fontSize: '1.25rem', fontWeight: 700 }}><span style={{ color: 'var(--primary-display)' }}>y</span></div>;
       const d = <p><span style={{ color: 'var(--primary-display)' }}>y</span></p>;`,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const src: Source = { sf, consts: new Map() };
    const spans: ts.JsxOpeningLikeElement[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isJsxOpeningElement(n) && n.tagName.getText() === 'span') spans.push(n);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    const phone = ENVS.find((e) => e.width === 375)!;
    // .hero h1 is clamp(2.25rem, 4.5vw, 3.5rem): 36px on a phone.
    expect(drawnSize(spans[0]!, src, phone)).toEqual({ px: 36, weight: 800 });
    // The share page's title: --text-lg is 1rem, 16px, below large text even in bold.
    expect(drawnSize(spans[1]!, src, phone)).toEqual({ px: 16, weight: 800 });
    expect(isLarge(16, 800)).toBe(false);
    expect(isLarge(20, 700)).toBe(true);
    expect(drawnSize(spans[2]!, src, phone)).toEqual({ px: 20, weight: 700 });
    // Nothing in the file fixes the size of a <p>: unknown, so the check fails.
    expect(drawnSize(spans[3]!, src, phone).px).toBeUndefined();
  });
});

// ---------- Every orange fill of the CSS files, in every state ----------

/**
 * Elements with an orange fill and no text inside, so no text color to check. A new
 * orange fill with no color of its own fails the test until it is added here.
 */
const NO_TEXT_FILLS: Record<string, string> = {
  '.schedule-toggle input:checked': 'the box of "Programar viaje"; its mark is drawn in black (bookingFields)',
  '.active-ride-banner__pulse': 'the ring that pulses behind the banner icon, an empty span',
  '.track-stepper-line--done': 'the line between two steps of the tracker, an empty div',
  '.profile-avatar-ring': 'a 3px ring around the avatar; the avatar inside has its own fill',
  '[aria-pressed="true"] > .book-switch': 'the track of a switch that is on, an empty span',
  '.track-route-dot--dropoff': 'the dot of the destination next to its address, an empty span',
  '.book-endpoint-dot--dropoff': 'the dot of the destination next to its address, an empty span',
  '.meter > span': 'the thin bar of a budget, an empty span',
  '.track-search-dot': 'the 8px dot that beats next to "Buscando conductores", an empty span',
};

/**
 * An element (and its ancestors) for a selector of the CSS, marked `data-contrast-target`.
 * A modifier class `block--mod` also gets `block`, as the markup always has both. The
 * theme part (`:root`, `[data-theme]`) comes from the environment, and the state
 * pseudo-classes from mount(). Undefined when the selector cannot be built.
 */
function elementFor(selector: string): string | undefined {
  const plain = selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '').replace(/:checked/g, '[type="checkbox"][checked]').replace(STATE_PSEUDO, '').trim();
  if (/[+~]/.test(plain)) return undefined;
  // The theme scope (`:root`, `html`, `[data-theme="dark"]`) is set by mount().
  const compounds = plain.split(/\s*>\s*|\s+/).filter((p) => p && !/^(:root|html)?(\[data-theme[^\]]*\])?$/.test(p));
  if (!compounds.length || compounds.some((p) => !/^([a-z][\w-]*)?(\.[\w-]+|\[[^\]]+\])*$/i.test(p))) return undefined;
  return compounds.reduceRight((inner, part, i) => {
    const tag = part.match(/^[a-z][\w-]*/i)?.[0] ?? 'div';
    const classes = [...part.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!);
    for (const c of [...classes]) if (c.includes('--')) classes.push(c.split('--')[0]!);
    const attrs = [...part.matchAll(/\[([\w-]+)(?:="?([^"\]]*)"?)?\]/g)].map((m) => ` ${m[1]}="${m[2] ?? ''}"`).join('');
    const target = i === compounds.length - 1 ? ' data-contrast-target=""' : '';
    return `<${tag} class="${[...new Set(classes)].join(' ')}"${attrs}${target}>${inner || 'Texto'}</${tag}>`;
  }, '');
}

describe('every orange fill of the CSS files keeps its text at 4.5:1 (TG-57, second round)', () => {
  it('in every theme, at rest, on hover, on focus and when pressed', () => {
    const failures: string[] = [];
    const seen = new Set<string>();
    for (const rule of styleRules()) {
      const fill = rule.declarations['background'] ?? rule.declarations['background-color'];
      if (!fill || !THEMES.some(([, theme]) => colorStops(fill.value, theme)?.some(isOrange))) continue;
      for (const { text } of rule.selectors) {
        const html = elementFor(text);
        if (!html) {
          failures.push(`${text}: cannot build an element for it; add it to ORANGE_FILLS by hand`);
          continue;
        }
        if (seen.has(html)) continue;
        seen.add(html);
        for (const env of ENVS) {
          const theme = THEMES[env.theme === 'dark' ? 1 : env.theme === null && env.prefersDark ? 2 : 0]![1];
          for (const states of STATES) {
            const el = mount(html, '[data-contrast-target]', env, states);
            const fillValue = cascaded(el, ['background', 'background-color'], env);
            const stops = colorStops(fillValue, theme);
            if (!stops?.some(isOrange)) continue;
            const colorValue = cascaded(el, ['color'], env);
            const where = `${text} (${env.name}, ${states.join('+') || 'rest'})`;
            if (colorValue === undefined) {
              if (!NO_TEXT_FILLS[text]) failures.push(`${where}: orange fill with no text color`);
              continue;
            }
            const problem = textOnFill(colorValue, stops, theme);
            if (problem) failures.push(`${where}: ${problem}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(seen.size).toBeGreaterThan(10);
  }, SLOW_TEST_MS);
});

describe.each(THEMES)('web theme compatibility in %s (TG-17)', (_, theme) => {
  it('paints booking cards, tracking actions and address dividers with the current surfaces', () => {
    for (const [alias, token] of Object.entries({
      '--card-bg': '--bg-card', '--bg-primary': '--bg', '--border-subtle': '--border-light',
    })) {
      expect(colorStops(theme[alias], theme), alias).toEqual(colorStops(theme[token], theme));
    }
  });

  it('keeps the address highlight and booking tint in step with the theme', () => {
    expect(colorStops(`rgb(${theme['--primary-rgb']})`, theme)).toEqual(colorStops(theme['--primary'], theme));
    expect(theme['--bg-accent']).toMatch(/^rgba\(var\(--primary-rgb\), 0\.05\)$/);
    expect(colorStops(theme['--success-alpha-10'], theme)?.[0]?.alpha).toBe(0.1);
  });

  it('keeps the support label legible over the tinted reply bubble', () => {
    // Support replies overlay the page with rgba(59,130,246,0.12).
    const page = theme['--bg']!;
    const bubble = [59, 130, 246].map((c, i) => {
      const base = parseInt(page.slice(1 + i * 2, 3 + i * 2), 16);
      return Math.round(0.12 * c + 0.88 * base).toString(16).padStart(2, '0');
    });
    expect(theme['--info']).toBeDefined();
    expect(contrast(theme['--info']!, '#' + bubble.join(''))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('dark mode before the theme script runs (TG-17)', () => {
  it('uses the same palette, tints and shadows without a theme attribute', () => {
    const defaults = rawTokens(':root');
    const fallback = rawTokens(':root:not([data-theme="light"]):not([data-theme="dark"])');
    expect({ ...defaults, ...fallback }).toEqual({ ...defaults, ...rawTokens('[data-theme="dark"]') });
  });

  // Compare the winning declarations, including hover and the phone-only bar.
  function surfaces(env: Env) {
    const read = (classes: string, prop = 'background', states: State[] = []) =>
      cascaded(mount(`<div class="${classes}"></div>`, 'div', env, states), [prop], env);
    const tip = (anchor: string, side: string) => {
      const html = `<div class="mapboxgl-popup-anchor-${anchor}"><span class="mapboxgl-popup-tip"></span></div>`;
      return cascaded(mount(html, 'span', env), [`border-${side}-color`], env);
    };
    return {
      store: read('btn-store'),
      storeText: read('btn-store', 'color'),
      storeHover: read('btn-store', 'background', ['hover']),
      whiteStore: read('btn-store btn-store--white'),
      corporate: read('bento-tile bento-tile--dark'),
      estimate: read('booking-estimate-card'),
      mobileBar: env.width === 360 ? read('booking-cta') : null,
      vehicle: read('ride-vehicle-icon'),
      completed: read('ride-status-badge ride-status-badge--completed'),
      canceled: read('ride-status-badge ride-status-badge--canceled'),
      wallet: read('wallet-tx-item'),
      popup: read('mapboxgl-popup-content'),
      topTip: tip('top', 'bottom'),
      bottomTip: tip('bottom', 'top'),
    };
  }

  it.each([360, 1366])('follows the system at %i px unless a saved theme overrides it', width => {
    const dark = surfaces({ name: 'saved dark', theme: 'dark', prefersDark: false, width });
    const light = surfaces({ name: 'saved light', theme: 'light', prefersDark: true, width });
    expect(dark.store).not.toBe(light.store);
    expect(surfaces({ name: 'system light', theme: null, prefersDark: false, width })).toEqual(light);
    expect(surfaces({ name: 'system dark', theme: null, prefersDark: true, width })).toEqual(dark);
  });
});

describe.each(THEMES)('ride history badges in %s (TG-17)', (name, theme) => {
  it.each(['completed', 'canceled', 'disputed'])('%s text reaches 4.5:1 on its tinted card', status => {
    const env: Env = {
      name, width: 360, prefersDark: name === 'system dark',
      theme: name === 'system dark' ? null : name === 'dark' ? 'dark' : 'light',
    };
    const badge = mount(
      `<div class="ride-card"><span class="ride-status-badge ride-status-badge--${status}"></span></div>`,
      'span', env,
    );
    const paint = (el: Element, property: string) => {
      const colors = colorStops(cascaded(el, [property], env), theme);
      expect(colors, property).toHaveLength(1);
      return colors![0]!;
    };
    const card = paint(badge.parentElement!, 'background');
    const tint = paint(badge, 'background');
    const text = paint(badge, 'color');
    const surface = over(tint.hex, tint.alpha, card.hex);
    expect(contrast(over(text.hex, text.alpha, surface), surface)).toBeGreaterThanOrEqual(4.5);
  });
});
