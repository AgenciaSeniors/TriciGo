import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every Claude session loads CLAUDE.md whole before it reads the first message. By January 2027 it was 1.2 MB, half of
// what a session can hold. It keeps the rules and an index; the sections live in docs/claude.
const ROOT = resolve(__dirname, '../../../..');
const TOPICS = join(ROOT, 'docs/claude');
const MAX_BYTES = 64 * 1024;

const index = readFileSync(join(ROOT, 'CLAUDE.md'), 'utf8');
const files = readdirSync(TOPICS).filter((name) => name.endsWith('.md'));

/** The `### ` titles of a file, without what looks like one inside a code block. */
function titles(text: string): string[] {
  let inCode = false;
  return text.split('\n').flatMap((line) => {
    if (line.startsWith('```')) inCode = !inCode;
    return !inCode && line.startsWith('### ') ? [line.slice(4)] : [];
  });
}

const sections = files.flatMap((file) =>
  titles(readFileSync(join(TOPICS, file), 'utf8')).map((title) => `- ${title} → \`${file}\``),
);

describe('CLAUDE.md', () => {
  it('stays short, because every session pays for it', () => {
    expect(statSync(join(ROOT, 'CLAUDE.md')).size, 'move the detail to docs/claude').toBeLessThanOrEqual(MAX_BYTES);
  });

  it('has in its index every section of docs/claude, with the file where it is', () => {
    expect(sections.length).toBeGreaterThan(200);
    const lines = new Set(index.split('\n'));
    expect(sections.filter((section) => !lines.has(section))).toEqual([]);
  });

  it('names no section that is not there', () => {
    const real = new Set(sections);
    const named = index.split('\n').filter((line) => / → `[\w-]+\.md`$/.test(line));
    expect(named.filter((line) => !real.has(line))).toEqual([]);
    expect(new Set(named).size, 'a title is twice in the index').toBe(named.length);
  });

  it('links every topic', () => {
    expect(files.filter((file) => !index.includes(`](docs/claude/${file})`))).toEqual([]);
  });
});
