// ============================================================
// Every page takes the font of the site (TG-17).
//
// A family written by hand is not the one the site loads: /track named
// 'Montserrat' while the loaded family was 'TriciGo Montserrat', so that page
// came out in the font of each phone.
// ============================================================

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const WEB = join(__dirname, '..', '..');
const SOURCES = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src'], { cwd: WEB, encoding: 'utf8' })
  .split('\n')
  // webFonts.ts is where the family gets its name.
  .filter((file) => /\.(tsx?|css)$/.test(file) && !file.includes('__tests__') && !file.endsWith('/webFonts.ts'))
  .map((file) => ({ file, text: readFileSync(join(WEB, file), 'utf8') }));

/** The variable of the site's font, the fallbacks after it and the fixed-width families of codes. */
const ALLOWED = /^(inherit|var\(--font-[a-z-]+\)|system-ui|sans-serif|ui-monospace|monospace|SFMono-Regular|Menlo|Monaco|Cascadia Mono|Roboto Mono)$/;

it('no page names a font of its own', () => {
  const found: string[] = [];
  for (const { file, text } of SOURCES) {
    for (const m of text.matchAll(/font-family:\s*([^;}]+)|fontFamily:\s*(?:'([^']+)'|"([^"]+)")/g)) {
      const families = (m[1] ?? m[2] ?? m[3])!.split(',').map((name) => name.trim().replace(/^['"]|['"]$/g, ''));
      for (const family of families) if (!ALLOWED.test(family)) found.push(`${file}: ${family}`);
      // A stack that starts at the system's font skips the site's.
      if (families[0] === 'system-ui') found.push(`${file}: system-ui`);
    }
  }
  expect(found).toEqual([]);
});
