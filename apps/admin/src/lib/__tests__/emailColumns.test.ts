import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// TG-155: a long email widened the whole table. Every DataTable column that
// shows an email cuts it (truncate) and keeps the whole address in the
// cell's title, which DataTable sets from truncate.text or the string cell.
const APP = join(__dirname, '..', '..', 'app');

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : pages(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

describe('email columns', () => {
  it('every email column in a table truncates', () => {
    const missing: string[] = [];
    let seen = 0;
    for (const file of pages(APP)) {
      const src = readFileSync(file, 'utf8');
      const re = /\{\s*id:\s*'email'/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        seen += 1;
        const rest = src.slice(m.index + 1);
        const next = rest.search(/\{\s*id:\s*'/);
        const column = next === -1 ? rest : rest.slice(0, next);
        if (!/truncate:/.test(column)) missing.push(relative(APP, file).split(sep).join('/'));
      }
    }
    expect(seen).toBeGreaterThanOrEqual(3);
    expect(missing).toEqual([]);
  });
});
