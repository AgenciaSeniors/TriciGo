// ============================================================
// The notes for App Review fit in App Store Connect and name real buttons.
//
// Read on 2026-12-23, the text to paste was twice Apple's limit,
// sent the reviewer to a card test mode that no longer exists and to an email
// account that was never created, and named a switch the driver app dropped.
//
// Each file has one block between ```text and ```: that is what is pasted.
// In it, "double quotes" hold the exact text of something in the app, in
// English or Spanish, and nothing else.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const LOCALES = join(ROOT, 'packages/i18n/src/locales');
/** App Store Connect, App Review Information, Notes: "up to 4000 bytes". */
const MAX_BYTES = 4000;

function texts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(texts) : [];
}
const onScreen = new Set(
  ['es', 'en'].flatMap((language) =>
    readdirSync(join(LOCALES, language))
      .filter((file) => /^(common|rider|driver)\.json$/.test(file))
      .flatMap((file) => texts(JSON.parse(readFileSync(join(LOCALES, language, file), 'utf8')))),
  ),
);

function problems(source: string): string[] {
  const blocks = [...source.matchAll(/^```text\n([\s\S]*?)\n```$/gm)].map((match) => match[1]!);
  const old = [...source.matchAll(/sandbox|9900 0000|reviewer-(?:rider|driver)@|fill in before submit/gi)].map((match) => `out of date: ${match[0]}`);
  if (blocks.length !== 1) return [`${blocks.length} blocks to paste, expected 1`, ...old];
  const notes = blocks[0]!;
  const bytes = Buffer.byteLength(notes);
  return [
    ...(bytes > MAX_BYTES ? [`${bytes} of ${MAX_BYTES} bytes`] : []),
    ...[...notes.matchAll(/"([^"]+)"/g)].filter((match) => !onScreen.has(match[1]!)).map((match) => `not in the app: ${match[1]}`),
    ...old,
  ];
}

describe.each(['client', 'driver'])('the App Review notes of the %s app', (app) => {
  it('fit in the field and say what the app shows', () => {
    const file = join(ROOT, `apps/${app}/store-metadata/app-store-review-notes.md`);
    expect(problems(readFileSync(file, 'utf8'))).toEqual([]);
  });
});

describe('the check', () => {
  const notes = (text: string) => `# Notes\n\n\`\`\`text\n${text}\n\`\`\`\n`;

  it('accepts a text of the app and exactly the limit', () => {
    expect(problems(notes('Tap "Conectarme".'))).toEqual([]);
    expect(problems(notes('a'.repeat(MAX_BYTES)))).toEqual([]);
  });

  it('counts bytes, not characters', () => {
    expect(problems(notes('á'.repeat(2001)))).toEqual(['4002 of 4000 bytes']);
  });

  it('finds a button that is not there, old payment data and a missing block', () => {
    expect(problems(notes('Turn on "Solo en línea durante un viaje".'))).toEqual(['not in the app: Solo en línea durante un viaje']);
    expect(problems(notes('The account is in sandbox mode.'))).toEqual(['out of date: sandbox']);
    expect(problems('# Notes')).toEqual(['0 blocks to paste, expected 1']);
  });
});
