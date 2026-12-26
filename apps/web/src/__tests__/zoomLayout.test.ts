// ============================================================
// Header and footer with enlarged text (TG-212, TG-213).
//
// At 200% text (root font 32 px) the signed-out header needed 497 px on a
// 360 px phone and 1009 px from 769 px up, and the four footer columns needed
// 889 px at 769 px: the page scrolled sideways and controls and links were off
// screen. The layout now adapts to the text size:
// - header and footer are size containers, and their breakpoints are in rem
//   inside @container rules. A rem in a container query follows the root font
//   size, while a rem in a media query is the browser's initial 16 px;
// - the header rows wrap when the controls still do not fit.
// The geometry itself is checked in Chromium (see the PR); these tests keep the
// rules from going away.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

interface AtBlock {
  prelude: string;
  body: string;
}

/** Every `@container` block: its prelude and its body (braces nest). */
function containerBlocks(css: string): AtBlock[] {
  const blocks: AtBlock[] = [];
  let i = 0;
  while (true) {
    const at = css.indexOf('@container', i);
    if (at < 0) return blocks;
    const open = css.indexOf('{', at);
    let j = open + 1;
    let depth = 1;
    while (depth > 0 && j < css.length) {
      if (css[j] === '{') depth += 1;
      if (css[j] === '}') depth -= 1;
      j += 1;
    }
    blocks.push({ prelude: css.slice(at + '@container'.length, open).trim(), body: css.slice(open + 1, j - 1) });
    i = j;
  }
}

/** The declarations of `selector` in a block of CSS (top-level rules only). */
function declarations(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rules = [...css.matchAll(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'g'))];
  return rules.map((m) => m[1]).join(';');
}

/** The stylesheet outside @media and @container blocks. */
function topLevel(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const at = css.slice(i).search(/@(media|container)/);
    if (at < 0) return out + css.slice(i);
    out += css.slice(i, i + at);
    let j = css.indexOf('{', i + at) + 1;
    let depth = 1;
    while (depth > 0 && j < css.length) {
      if (css[j] === '{') depth += 1;
      if (css[j] === '}') depth -= 1;
      j += 1;
    }
    i = j;
  }
  return out;
}

/** The container blocks of `name` whose condition is a maximum width in rem. */
function remMaxWidthBlocks(name: string): AtBlock[] {
  return containerBlocks(CSS).filter((b) => {
    if (!b.prelude.startsWith(`${name} `)) return false;
    return /\((?:width\s*<\s*|max-width:\s*)[\d.]+rem\)/.test(b.prelude);
  });
}

describe('header with enlarged text (TG-212)', () => {
  it('is a size container', () => {
    const header = declarations(topLevel(CSS), '.header-glass');
    expect(header).toMatch(/container-type:\s*inline-size/);
    expect(header).toMatch(/container-name:\s*site-header/);
  });

  it('switches to the menu below a width in rem, not in px', () => {
    const blocks = remMaxWidthBlocks('site-header');
    const signedOut = blocks.find((b) => /(^|[}\s])\.nav-desktop\s*\{[^}]*display:\s*none/.test(b.body));
    expect(signedOut, 'no @container site-header rule in rem hides the desktop links').toBeDefined();
    expect(declarations(signedOut!.body, '.nav-mobile-toggle')).toMatch(/display:\s*flex/);
    expect(declarations(signedOut!.body, '.nav-mobile-menu')).toMatch(/display:\s*flex/);
    // The signed-in bar needs more room, so it has its own, larger threshold.
    const signedIn = blocks.find((b) => /\.header-signed-in \.nav-desktop\s*\{[^}]*display:\s*none/.test(b.body));
    expect(signedIn, 'no @container site-header rule in rem for the signed-in links').toBeDefined();
    const rem = (b: AtBlock) => Number(b.prelude.match(/([\d.]+)rem/)![1]);
    expect(rem(signedIn!)).toBeGreaterThan(rem(signedOut!));
  });

  it('lets the bar, the phone controls and the desktop links wrap', () => {
    const css = topLevel(CSS);
    expect(declarations(css, '.header-bar')).toMatch(/flex-wrap:\s*wrap/);
    expect(declarations(css, '.nav-mobile-toggle')).toMatch(/flex-wrap:\s*wrap/);
    expect(declarations(css, '.nav-mobile-toggle')).toMatch(/margin-left:\s*auto/);
    expect(declarations(css, '.nav-desktop')).toMatch(/flex-wrap:\s*wrap/);
  });
});

describe('mobile notification count with enlarged text (TG-17)', () => {
  const link = '.nav-mobile-menu a[href="/notifications"]';
  const css = topLevel(CSS);

  it('lets the label and count move onto separate lines in a narrow row', () => {
    const row = declarations(css, link);
    expect(row).toMatch(/flex-wrap:\s*wrap/);
    expect(row).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it('keeps the count together and reserves room for enlarged text and the pulse', () => {
    const badge = declarations(css, `${link} > .badge-pulse`);
    expect(badge).toMatch(/flex-shrink:\s*0/);
    expect(badge).toMatch(/white-space:\s*nowrap/);
    expect(badge).toMatch(/min-height:\s*1\.5em/);
    expect(badge).toMatch(/margin-block:\s*0\.15em/);
  });
});

describe('footer with enlarged text (TG-213)', () => {
  it('is a size container', () => {
    const footer = declarations(topLevel(CSS), '.footer-enhanced');
    expect(footer).toMatch(/container-type:\s*inline-size/);
    expect(footer).toMatch(/container-name:\s*site-footer/);
  });

  it('goes to two by two below a width in rem, never leaving Legal alone', () => {
    const block = remMaxWidthBlocks('site-footer').find((b) => /\.footer-grid\s*\{/.test(b.body));
    expect(block, 'no @container site-footer rule in rem for .footer-grid').toBeDefined();
    const columns = declarations(block!.body, '.footer-grid').match(/grid-template-columns:\s*([^;]+)/)?.[1].trim() ?? '';
    const count = /^repeat\((\d+),/.test(columns) ? Number(columns.match(/^repeat\((\d+),/)![1]) : columns.split(/\s+/).length;
    // Four blocks: two columns fill two full rows.
    expect(count).toBe(2);
  });

  it('comes before the phone rule, so a phone still stacks the blocks', () => {
    const container = CSS.search(/@container site-footer/);
    const phone = CSS.search(/@media \(max-width: 768px\)\s*\{\s*\.footer-grid/);
    expect(container).toBeGreaterThan(-1);
    expect(container).toBeLessThan(phone);
  });
});

describe('store names with enlarged text (TG-314)', () => {
  it('keeps one line at normal sizes and stacks without an orphan dot below the pair width', () => {
    expect(declarations(topLevel(CSS), '.footer-stores')).toMatch(/white-space:\s*nowrap/);
    const block = remMaxWidthBlocks('site-footer').find((b) => /\.footer-stores\s*\{/.test(b.body));
    expect(block, 'no size fallback for the 8.75rem pair').toBeDefined();
    const threshold = Number(block!.prelude.match(/([\d.]+)rem/)?.[1]);
    expect(threshold).toBeGreaterThanOrEqual(8.75);
    expect(threshold).toBeLessThan(10);
    const pair = declarations(block!.body, '.footer-stores');
    expect(pair).toMatch(/display:\s*flex/);
    expect(pair).toMatch(/flex-direction:\s*column/);
    expect(declarations(block!.body, '.footer-store-separator')).toMatch(/display:\s*none/);
  });
});

describe('active rides with enlarged text (TG-10)', () => {
  it('moves tracking below the title as text grows beyond the phone breakpoint', () => {
    const banner = declarations(topLevel(CSS), '.active-ride-banner');
    expect(banner).toMatch(/container-type:\s*inline-size/);
    expect(banner).toMatch(/container-name:\s*active-ride/);
    const block = remMaxWidthBlocks('active-ride').find((b) =>
      /flex-basis:\s*100%/.test(declarations(b.body, '.active-ride-banner__cta')));
    expect(declarations(block?.body ?? '', '.active-ride-banner__inner')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('reserves the 2px focus outline and 2px offset when tabbing between rides', () => {
    const link = declarations(topLevel(CSS), '.active-ride-banner__cta');
    const margin = link.match(/scroll-margin-block:\s*(\d+)px\s*;/);
    expect(Number(margin?.[1] ?? 0)).toBeGreaterThanOrEqual(4);
  });

  it('allows the tracking label to wrap inside a phone', () => {
    const link = declarations(topLevel(CSS), '.active-ride-banner__cta');
    expect(link).not.toMatch(/white-space:\s*nowrap/);
    expect(link).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
