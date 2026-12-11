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
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tricigo/api', () => ({ useFeatureFlag: () => true }));

import { WebFooter } from '../app/web-footer';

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
    const offenders: string[] = [];
    for (const path of sourceFiles(SRC)) {
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
        // `color:` itself, not border-color or backgroundColor.
        for (const m of line.matchAll(/(?<![A-Za-z-])color\s*:\s*([^,;}]*)/g)) {
          if (/var\(--primary\)(?![-\w])/.test(m[1]!)) offenders.push(`${path.slice(SRC.length)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('no orange button has white text', () => {
    const FILL = /background(?:Color)?\s*:\s*([^,\n}]*)/;
    const WHITE = /['"](#fff|#ffffff|white)['"]/i;
    const ORANGE = /var\(--primary\)(?!-)|var\(--gradient-primary\)|var\(--primary-dark\)|#ff4d00/i;
    const offenders: string[] = [];
    for (const path of sourceFiles(SRC).filter((p) => /\.tsx?$/.test(p))) {
      const source = readFileSync(path, 'utf8');
      for (const m of source.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
        const bg = m[1]!.match(FILL)?.[1] ?? '';
        const color = m[1]!.match(/(?<![A-Za-z-])color\s*:\s*([^,\n}]*)/)?.[1] ?? '';
        // A fixed orange fill with a fixed white text. Fills and colors that depend on a
        // condition were set by hand: white only where the fill is not orange.
        if (ORANGE.test(bg) && !bg.includes('?') && WHITE.test(color) && !color.includes('?')) {
          offenders.push(`${path.slice(SRC.length)}:${source.slice(0, m.index).split('\n').length}`);
        }
      }
    }
    for (const rule of ['.btn-primary-solid', '.btn-primary', '.rides-filter-tab--active']) {
      const body = CSS.slice(CSS.indexOf(`${rule} {`), CSS.indexOf('}', CSS.indexOf(`${rule} {`)));
      if (!/color:\s*var\(--on-primary\)/.test(body)) offenders.push(`globals.css ${rule}`);
    }
    expect(offenders).toEqual([]);
  });
});

// ------------------------------------------------------------
// Which rule wins on an orange fill, also with the mouse over it (TG-57).
//
// `.rides-filter-tab:hover` (0,2,0) beat `.rides-filter-tab--active` (0,1,0) and
// painted the orange --primary-text on the orange tab: Chrome measured 1.85:1 in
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
  selectors: Array<{ marked: string; spec: number }>;
  declarations: Record<string, { value: string; important: boolean }>;
}

let STYLE_RULES: StyleRule[] | undefined;

/** The style rules of globals.css in source order, parsed once by jsdom. */
function styleRules(): StyleRule[] {
  if (STYLE_RULES) return STYLE_RULES;
  const style = document.createElement('style');
  style.textContent = CSS;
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
          marked: selector.replace(STATE_PSEUDO, (_m, state: string) => `[data-state-${state}]`),
          spec: specificity(selector),
        }));
      out.push({ media, selectors, declarations });
    }
  };
  walk([...style.sheet!.cssRules], []);
  style.remove();
  STYLE_RULES = out;
  return out;
}

/**
 * The value of the winning declaration of any of `props` for `el`, as globals.css
 * cascades it. A state pseudo-class matches through the `data-state-*` marks of mount().
 */
function cascaded(el: Element, props: string[], env: Env): string | undefined {
  let best: { value: string; important: number; spec: number; order: number } | undefined;
  styleRules().forEach((rule, order) => {
    if (!rule.media.every((text) => mediaApplies(text, env))) return;
    let spec = -1;
    for (const { marked, spec: s } of rule.selectors) {
      try {
        if (el.matches(marked)) spec = Math.max(spec, s);
      } catch {
        unmatchable.add(marked);
      }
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
  ['the active rides filter tab', ACTIVE_TAB, '.rides-filter-tab--active'],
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
  }, 20_000);

  it('a tab that is not active still turns orange on hover', () => {
    for (const env of ENVS) {
      expect(cascaded(mount(INACTIVE_TAB, '.rides-filter-tab', env, ['hover']), ['color'], env), env.name).toBe('var(--primary-text)');
      expect(cascaded(mount(INACTIVE_TAB, '.rides-filter-tab', env), ['color'], env), env.name).toBe('var(--text-secondary)');
    }
  });
});
