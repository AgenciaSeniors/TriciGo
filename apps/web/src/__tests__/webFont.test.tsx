// ============================================================
// The font of the website is Inter, served by the site itself (TG-17).
//
// - A family written by hand is not the one the site loads: /track named
//   'Montserrat' while the loaded family was 'TriciGo Montserrat', so that page
//   came out in the font of each phone.
// - The files have the weights 400 to 800 and no others: a lighter or heavier
//   text would come out in the nearest one.
// - Browsers draw buttons and fields in their own font unless told not to.
// - The share images need the font as files.
// ============================================================

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it, vi } from 'vitest';

const drawn = vi.hoisted(() => [] as Array<{ fonts?: Array<{ name: string; weight: number; data: Uint8Array }> }>);
vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(_element: unknown, options: (typeof drawn)[number]) { drawn.push(options); }
  },
}));

const WEB = join(__dirname, '..', '..');
const SOURCES = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src'], { cwd: WEB, encoding: 'utf8' })
  .split('\n')
  .filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes('__tests__'))
  .map((file) => ({ file, text: readFileSync(join(WEB, file), 'utf8') }));

/** Generic families and the fixed-width ones of codes; anything else has to be the site's font. */
const NOT_OURS = /^(inherit|system-ui|ui-monospace|monospace|sans-serif|SFMono-Regular|Menlo|Monaco|Cascadia Mono|Roboto Mono|var\(--font-inter\))$/;

describe('the font of the website', () => {
  it('no page names a font family the site does not load', () => {
    const found: string[] = [];
    for (const { file, text } of SOURCES) {
      if (file.endsWith('webFonts.ts')) continue;
      const values = [...text.matchAll(/font-family:\s*([^;}]+)|fontFamily:\s*(?:'([^']+)'|"([^"]+)")/g)];
      for (const m of values) {
        for (const name of (m[1] ?? m[2] ?? m[3])!.split(',')) {
          const family = name.trim().replace(/^['"]|['"]$/g, '');
          if (family && !NOT_OURS.test(family)) found.push(`${file}: ${family}`);
        }
      }
      if (/montserrat/i.test(text.replace(/\/\*[\s\S]*?\*\//g, ''))) found.push(`${file}: Montserrat`);
    }
    expect(found).toEqual([]);
  });

  it('every weight in use is one the files have (400 to 800)', () => {
    const found: string[] = [];
    for (const { file, text } of SOURCES) {
      for (const m of text.matchAll(/(?:font-weight|fontWeight):([^;,}\n]+)/g)) {
        for (const [weight] of m[1]!.matchAll(/\b\d{3}\b/g)) {
          if (Number(weight) < 400 || Number(weight) > 800) found.push(`${file}: ${weight}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('buttons and fields use the font of the page', () => {
    const css = postcss.parse(readFileSync(join(WEB, 'src/app/globals.css'), 'utf8'));
    const inheriting = new Set<string>();
    css.walkDecls('font-family', (decl) => {
      if (decl.value === 'inherit' && decl.parent?.type === 'rule' && decl.parent.parent?.type === 'root') {
        for (const selector of (decl.parent as postcss.Rule).selectors) inheriting.add(selector);
      }
    });
    expect([...inheriting]).toEqual(expect.arrayContaining(['button', 'input', 'select', 'textarea']));
  });
});

describe('the share images', () => {
  it('are drawn in Inter, in the two weights they use', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(WEB);
    const { default: siteCard } = await import('@/app/opengraph-image');
    const { codeLinkImage } = await import('@/lib/codeLinkImage');
    await siteCard();
    codeLinkImage('refer', 'ABC123', { width: 1200, height: 630 });
    expect(drawn).toHaveLength(2);
    for (const { fonts } of drawn) {
      expect(fonts?.map((font) => `${font.name} ${font.weight}`)).toEqual(['Inter 500', 'Inter 800']);
      // A TrueType file: next/og reads neither woff2 nor variable fonts.
      for (const font of fonts!) expect(Buffer.from(font.data.subarray(0, 4)).toString('hex')).toBe('00010000');
    }
    vi.restoreAllMocks();
  });
});
