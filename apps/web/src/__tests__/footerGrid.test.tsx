// ============================================================
// The footer's columns on a desktop screen (TG-49).
//
// The footer has four blocks (brand, Links, Servicios, Legal) and the desktop
// grid had three columns, so "Legal" dropped alone to a second row. The test
// renders the footer and checks that the desktop rule in globals.css has a
// column for each block.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tricigo/api', () => ({ useFeatureFlag: () => true }));

import { WebFooter } from '../app/web-footer';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8');

/** The stylesheet without its @media blocks (their braces nest). */
function withoutMediaBlocks(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@media', i);
    if (at < 0) return out + css.slice(i);
    out += css.slice(i, at);
    let j = css.indexOf('{', at) + 1;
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

/** Columns of the desktop `.footer-grid` rule, the one outside any @media block. */
function desktopFooterGridColumns(): number {
  const rule = withoutMediaBlocks(CSS).match(/\.footer-grid\s*\{([^}]*)\}/);
  if (!rule) throw new Error('no .footer-grid rule outside @media');
  const columns = rule[1].match(/grid-template-columns:\s*([^;]+);/);
  if (!columns) throw new Error('.footer-grid has no grid-template-columns');
  const value = columns[1].trim();
  const repeat = value.match(/^repeat\((\d+),/);
  return repeat ? Number(repeat[1]) : value.split(/\s+/).length;
}

function footerBlocks(): number {
  const host = document.createElement('div');
  host.innerHTML = renderToString(<WebFooter />);
  const grid = host.querySelector('.footer-grid');
  if (!grid) throw new Error('the footer has no .footer-grid');
  return grid.children.length;
}

describe('footer grid', () => {
  it('has a desktop column for each block, so none drops to a second row', () => {
    expect(footerBlocks()).toBe(4);
    expect(desktopFooterGridColumns()).toBe(footerBlocks());
  });

  it('still stacks the blocks on a phone', () => {
    const phone = CSS.match(/@media \(max-width: 768px\)\s*\{\s*\.footer-grid\s*\{([^}]*)\}/);
    expect(phone?.[1]).toMatch(/grid-template-columns:\s*1fr;/);
  });
});
