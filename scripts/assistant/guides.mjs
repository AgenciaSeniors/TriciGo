// Writes supabase/functions/driver-assistant/guides.ts from the driver guides of docs/help/conductor
// (es, en, pt): what La Piquera reads to answer. scripts/check-docs.mjs makes a change of screen
// update its guide, and packages/api's tests fail if the generated file is stale.
//   node scripts/assistant/guides.mjs          writes the file
//   node scripts/assistant/guides.mjs --check  exits 1 if it is stale
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = join(ROOT, 'docs', 'help', 'conductor');
export const OUTPUT = join(ROOT, 'supabase', 'functions', 'driver-assistant', 'guides.ts');
const LOCALES = ['es', 'en', 'pt'];

const QUOTES = { es: ['«', '»'], en: ['“', '”'], pt: ['“', '”'] };
/**
 * The guide as plain text: the app draws it without markup and the model reads it the same way. A text
 * of the screen with a full stop or a question mark in it stays between quotes: without the bold,
 * nothing else says where it ends.
 */
export function plainText(markdown, locale = 'es') {
  const [open, close] = QUOTES[locale];
  return markdown
    .replace(/\[([^\]]+)\]\(https?:\/\/([^)\s]+)\)/g, (_, text, url) => (text.includes(url) ? text : `${text} (${url.replace(/\/$/, '')})`))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+(.+)$/gm, '$1:')
    .replace(/\*\*([^*]+)\*\*/g, (_, bold) => (/[.!?…]/.test(bold) ? `${open}${bold}${close}` : bold))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function read(file, locale) {
  const [, header, body] = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  if (!header) throw new Error(`${relative(ROOT, file)}: no front matter`);
  const { title } = JSON.parse(header);
  const text = plainText(body, locale);
  if (!title || !text) throw new Error(`${relative(ROOT, file)}: no title or no text`);
  if (text.length > 4000) throw new Error(`${relative(ROOT, file)}: ${text.length} characters, more than a turn can carry`);
  return { title, text };
}

export function buildGuides() {
  const ids = readdirSync(SOURCE, { recursive: true })
    .map((name) => String(name).replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.es.md'))
    .map((name) => name.slice(0, -'.es.md'.length))
    .sort();
  const guides = ids.map((id) => {
    const byLocale = LOCALES.map((locale) => [locale, read(join(SOURCE, `${id}.${locale}.md`), locale)]);
    return {
      id,
      title: Object.fromEntries(byLocale.map(([locale, guide]) => [locale, guide.title])),
      text: Object.fromEntries(byLocale.map(([locale, guide]) => [locale, guide.text])),
    };
  });
  return `// GENERATED from docs/help/conductor by scripts/assistant/guides.mjs. Do not edit: change the guide and run it.
import type { Locale } from './types.ts';

export interface Guide {
  id: string;
  title: Record<Locale, string>;
  text: Record<Locale, string>;
}

export const GUIDES: readonly Guide[] = ${JSON.stringify(guides, null, 2)};
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fresh = buildGuides();
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n');
    } catch { /* not written yet: stale */ }
    if (current !== fresh) {
      console.error('driver-assistant/guides.ts is stale: run node scripts/assistant/guides.mjs');
      process.exit(1);
    }
  } else {
    writeFileSync(OUTPUT, fresh);
    console.log(`${relative(ROOT, OUTPUT)}: ${fresh.length} characters`);
  }
}
