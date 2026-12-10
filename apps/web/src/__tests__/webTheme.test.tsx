// ============================================================
// The theme is on <html> before the first paint (TG-125).
//
// With the phone in dark mode and no saved choice, nothing wrote data-theme:
// the text turned light and the panels, styled for [data-theme="dark"], stayed
// white. The script of <head> now writes it for the saved choice and for the
// system one. These run the script itself, not a copy.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/font/local', () => ({ default: () => ({ variable: 'font' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

import RootLayout from '@/app/layout';
import { THEME_SCRIPT, THEME_STORAGE_KEY } from '@/lib/themeScript';
import { resolveTheme, setThemePreference, subscribeToTheme, toggleTheme } from '@/lib/webTheme';

const html = document.documentElement;
let systemDark = false;
let systemListeners: Set<() => void>;

beforeEach(() => {
  systemDark = false;
  systemListeners = new Set();
  localStorage.clear();
  html.removeAttribute('data-theme');
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-color-scheme: dark)' && systemDark;
    },
    addEventListener: (_: string, fn: () => void) => systemListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => systemListeners.delete(fn),
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setThemePreference('system');
});

const runHeadScript = () => new Function(THEME_SCRIPT)();

describe('the script of <head>', () => {
  it.each([
    { saved: 'dark', system: false, theme: 'dark' },
    { saved: 'light', system: true, theme: 'light' },
    { saved: null, system: true, theme: 'dark' },
    { saved: null, system: false, theme: 'light' },
    { saved: 'purple', system: true, theme: 'dark' },
  ])('saved $saved, system dark $system: $theme, as resolveTheme()', ({ saved, system, theme }) => {
    if (saved) localStorage.setItem(THEME_STORAGE_KEY, saved);
    systemDark = system;
    runHeadScript();
    expect(html.getAttribute('data-theme')).toBe(theme);
    expect(resolveTheme()).toBe(theme);
  });

  it('follows the system when the browser blocks localStorage', () => {
    systemDark = true;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    runHeadScript();
    expect(html.getAttribute('data-theme')).toBe('dark');
  });

  it('is the first thing in <head>, before the body', () => {
    const page = renderToString(<RootLayout><p>contenido</p></RootLayout>);
    const head = page.slice(page.indexOf('<head>') + '<head>'.length);
    expect(head.startsWith(`<script>${THEME_SCRIPT}</script>`)).toBe(true);
  });

  it('the CSP lets it run without a hash or a nonce, which would block the scripts of Next', () => {
    const config = readFileSync(join(__dirname, '..', '..', 'next.config.ts'), 'utf8');
    const scriptSrc = config.match(/"script-src [^"]*"/)![0];
    expect(scriptSrc).toContain("'unsafe-inline'");
    expect(scriptSrc).not.toMatch(/'(nonce|sha\d+)-/);
  });
});

describe('an open page', () => {
  it('follows the system while nothing is saved, and stops after a choice', () => {
    const listener = vi.fn();
    const stop = subscribeToTheme(listener);
    systemDark = true;
    systemListeners.forEach((fn) => fn());
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(listener).toHaveBeenCalledTimes(1);

    toggleTheme();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    systemListeners.forEach((fn) => fn());
    expect(html.getAttribute('data-theme')).toBe('light');
    stop();
    expect(systemListeners.size).toBe(0);
  });

  it('follows the choice made in another tab', () => {
    const stop = subscribeToTheme(() => {});
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY }));
    expect(html.getAttribute('data-theme')).toBe('dark');
    stop();
  });

  it('keeps the choice for the visit when it cannot be saved', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    setThemePreference('dark');
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(resolveTheme()).toBe('dark');
  });
});

// ── Text fields ──

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '__tests__') return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sources(path) : path.endsWith('.tsx') ? [path] : [];
  });
}

/** The text from `start` to the `end` that is outside every brace. */
function untilOutsideBraces(text: string, start: number, end: string): string {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === end && depth === 0 && text[i - 1] !== '=') return text.slice(start, i);
    if (text[i] === '{') depth++;
    if (text[i] === '}') depth--;
  }
  return text.slice(start);
}

const hasColors = (style: string) => /\bbackground\b/.test(style) && /\bcolor:/.test(style);

describe('text fields', () => {
  it('every one sets its background and its text color: a browser default is white in the dark theme', () => {
    const bad: string[] = [];
    let checked = 0;
    for (const file of sources(join(__dirname, '..'))) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/<(input|textarea|select)\b/g)) {
        const tag = untilOutsideBraces(text, match.index, '>');
        if (/type="(file|checkbox|radio|range)"/.test(tag)) continue;
        checked++;
        if (tag.includes('input-base') || hasColors(tag)) continue;
        // style={inputStyle} or style={{ ...inputStyle, flex: 1 }}
        const name = tag.match(/style=\{(?:\{\s*\.\.\.)?(\w+)/)?.[1];
        const at = name ? text.search(new RegExp(`const ${name}\\b`)) : -1;
        if (at >= 0 && hasColors(untilOutsideBraces(text, at, ';'))) continue;
        bad.push(`${file}:${text.slice(0, match.index).split('\n').length}`);
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(bad).toEqual([]);
  });
});
