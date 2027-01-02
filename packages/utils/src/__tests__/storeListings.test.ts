// ============================================================
// The store texts fit in the stores (TG-436, TG-437).
//
// The English summary of the rider app had 83 characters and the Spanish name
// of the driver app 36, for limits of 80 and 30. The console only says so when
// someone pastes the text on release day. This reads the texts we keep in
// apps/<app>/store-metadata and measures them against each store's limit.
//
// Each limit is read the strictest way: an emoji counts as the two UTF-16 units
// it takes, and the App Store keywords are counted in bytes.
//
// The release notes have their own check: `pnpm check:release-notes`.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

interface Field {
  /** The heading of the field, in the file. */
  heading: RegExp;
  limit: number;
}

const GOOGLE_PLAY: Record<string, Field> = {
  title: { heading: /^## (?:Nombre de la app|App Name)$/, limit: 30 },
  summary: { heading: /^## (?:Descripción corta|Short Description)\b/, limit: 80 },
  description: { heading: /^## (?:Descripción larga|Full Description)\b/, limit: 4000 },
};
const APP_STORE: Record<string, Field & { bytes?: boolean }> = {
  keywords: { heading: /^#+ Keywords field \(max|Keywords field \(max 100/, limit: 100, bytes: true },
  subtitle: { heading: /^### Subtitle\b/, limit: 30 },
  'promotional text': { heading: /^### Promotional Text\b/, limit: 170 },
};

/** The text under a heading, up to the next one. */
function section(source: string, heading: RegExp): string {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return '';
  const end = lines.findIndex((line, index) => index > start && /^#+ /.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

/** The text inside the first ``` block of a section. */
const fenced = (text: string) => /```\n([\s\S]+?)\n```/.exec(text)?.[1]!.trim() ?? '';

function check(name: string, text: string, limit: number, bytes = false): string[] {
  const size = bytes ? Buffer.byteLength(text) : text.length;
  if (size === 0) return [`${name}: not found`];
  return size > limit ? [`${name}: ${size} of ${limit}: ${text.slice(0, 90)}`] : [];
}

const listing = (file: string, source: string) =>
  Object.entries(GOOGLE_PLAY).flatMap(([name, field]) => check(`${file}: ${name}`, section(source, field.heading), field.limit));
const appStore = (file: string, source: string) =>
  Object.entries(APP_STORE).flatMap(([name, field]) => check(`${file}: ${name}`, fenced(section(source, field.heading)), field.limit, field.bytes));

describe.each(['client', 'driver'])('the store texts of the %s app', (app) => {
  const dir = `apps/${app}/store-metadata`;

  it.each(['es', 'en'])('fit in Google Play (%s)', (language) => {
    const file = `${dir}/${language}/listing.md`;
    expect(listing(file, read(file))).toEqual([]);
  });

  it('fit in the App Store', () => {
    const file = `${dir}/aso-keywords-private.md`;
    expect(appStore(file, read(file))).toEqual([]);
  });
});

describe('the check', () => {
  const fields = (title: string, summary: string) => `## App Name\n${title}\n\n## Short Description (80 characters max)\n${summary}\n\n## Full Description (4000 characters max)\nText.\n\n## Category\nMaps\n`;

  it('finds a long text, a long text with emoji and a missing field', () => {
    expect(listing('x', fields('A'.repeat(30), 'B'.repeat(80)))).toEqual([]);
    expect(listing('x', fields('A'.repeat(31), 'B'.repeat(81)))).toEqual([`x: title: 31 of 30: ${'A'.repeat(31)}`, `x: summary: 81 of 80: ${'B'.repeat(81)}`]);
    expect(listing('x', fields('A', `${'B'.repeat(79)}🛺`))).toHaveLength(1);
    expect(listing('x', '## App Name\nTriciGo\n')).toEqual(['x: summary: not found', 'x: description: not found']);
  });

  it('counts the keywords in bytes', () => {
    const source = `### Keywords field (max 100 caracteres)\n\n\`\`\`\n${'ñ'.repeat(51)}\n\`\`\`\n\n### Subtitle\n\`\`\`\nA\n\`\`\`\n\n### Promotional Text\n\`\`\`\nB\n\`\`\`\n`;
    expect(appStore('x', source)).toEqual([`x: keywords: 102 of 100: ${'ñ'.repeat(51)}`]);
  });
});
