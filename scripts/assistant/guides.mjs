// Writes what the assistant reads to answer, from the help guides (es, en, pt): the ones of the drivers
// (docs/help/conductor) and the ones of the passengers (docs/help/pasajero), which lose what only
// happens on the website: who asks is in the app. scripts/check-docs.mjs makes a change of screen
// update its guide, and packages/api's tests fail if a generated file is stale.
//   node scripts/assistant/guides.mjs          writes the two files
//   node scripts/assistant/guides.mjs --check  exits 1 if one is stale
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FUNCTION = join(ROOT, 'supabase', 'functions', 'driver-assistant');
export const OUTPUT = join(FUNCTION, 'guides.ts');
export const RIDER_OUTPUT = join(FUNCTION, 'rider', 'guides.ts');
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

const WEB_HEADING = /\b(?:web|website|site)\b/i;
const WEB_SENTENCE = /^(?:En la web|Si la web|On the web(?:site)?|If the website|No site|Na web|Se o site)\b/;
/** Without the sections and the sentences that are about the website. */
export function withoutWeb(markdown) {
  return markdown.split(/^(?=## )/m).filter((section) => !(section.startsWith('## ') && WEB_HEADING.test(section.split('\n')[0])))
    .join('').split('\n').map((line) => {
      const [, mark, said] = line.match(/^(\s*(?:\d+\.|[-•])?\s*)(.*)$/);
      // A text of the screen is one piece, with its own full stops.
      const kept = said.replace(/\*\*[^*]+\*\*/g, (bold) => bold.replaceAll(' ', '\u00A0')).split(/(?<=[.!?…][*»”)]{0,3}) +/).filter((sentence) => !WEB_SENTENCE.test(sentence)).join(' ').replaceAll('\u00A0', ' ');
      if ((kept.match(/\*\*/g) ?? []).length % 2) throw new Error(`cut in the middle of a bold text: ${line}`);
      return kept || !said ? mark + kept : null;
    }).filter((line) => line !== null).join('\n');
}

function read(file, locale, clean = (markdown) => markdown) {
  const [, header, body] = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
  if (!header) throw new Error(`${relative(ROOT, file)}: no front matter`);
  const { title } = JSON.parse(header);
  const text = plainText(clean(body), locale);
  if (!title || !text) throw new Error(`${relative(ROOT, file)}: no title or no text`);
  if (text.length > 4000) throw new Error(`${relative(ROOT, file)}: ${text.length} characters, more than a turn can carry`);
  return { title, text };
}

const APPS = {
  driver: { source: 'conductor', output: OUTPUT, types: './types.ts', own: true },
  rider: { source: 'pasajero', output: RIDER_OUTPUT, types: '../guides.ts', clean: withoutWeb },
};

export function buildGuides(app = 'driver') {
  const { source, types, own, clean } = APPS[app];
  const folder = join(ROOT, 'docs', 'help', source);
  const ids = readdirSync(folder, { recursive: true })
    .map((name) => String(name).replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.es.md'))
    .map((name) => name.slice(0, -'.es.md'.length))
    .sort();
  const guides = ids.map((id) => {
    const byLocale = LOCALES.map((locale) => [locale, read(join(folder, `${id}.${locale}.md`), locale, clean)]);
    return {
      id,
      title: Object.fromEntries(byLocale.map(([locale, guide]) => [locale, guide.title])),
      text: Object.fromEntries(byLocale.map(([locale, guide]) => [locale, guide.text])),
    };
  });
  return `// GENERATED from docs/help/${source} by scripts/assistant/guides.mjs. Do not edit: change the guide and run it.
import type { ${own ? 'Locale' : 'Guide'} } from '${types}';
${own ? `
export interface Guide {
  id: string;
  title: Record<Locale, string>;
  text: Record<Locale, string>;
}
` : ''}
export const ${own ? 'GUIDES' : 'RIDER_GUIDES'}: readonly Guide[] = ${JSON.stringify(guides, null, 2)};
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [app, { output }] of Object.entries(APPS)) {
    const fresh = buildGuides(app);
    if (process.argv.includes('--check')) {
      let current = '';
      try {
        current = readFileSync(output, 'utf8').replace(/\r\n/g, '\n');
      } catch { /* not written yet: stale */ }
      if (current !== fresh) {
        console.error(`${relative(ROOT, output)} is stale: run node scripts/assistant/guides.mjs`);
        process.exitCode = 1;
      }
    } else {
      writeFileSync(output, fresh);
      console.log(`${relative(ROOT, output)}: ${fresh.length} characters`);
    }
  }
}
