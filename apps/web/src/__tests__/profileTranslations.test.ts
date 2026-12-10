// ============================================================
// Every text key of the profile pages exists in es, en and pt, in the
// namespace the page reads (TG-136). A missing key shows its Spanish
// defaultValue, so English and Portuguese were half translated and nothing
// failed. /profile/corporate is not covered yet (see EXCLUDED).
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PROFILE = resolve(__dirname, '../app/profile');
const LOCALES = resolve(__dirname, '../../../../packages/i18n/src/locales');
const LANGUAGES = ['es', 'en', 'pt'];
/** Business accounts: around 75 keys still missing, its own task. */
const EXCLUDED = new Set(['corporate']);

type Tree = { [key: string]: string | Tree };

function locale(language: string, ns: string): Tree {
  return JSON.parse(readFileSync(join(LOCALES, language, `${ns}.json`), 'utf8')) as Tree;
}

function has(tree: Tree, key: string): boolean {
  let node: string | Tree | undefined = tree;
  for (const part of key.split('.')) {
    if (typeof node !== 'object') return false;
    node = node[part];
  }
  return typeof node === 'string';
}

const pages = ['', ...readdirSync(PROFILE, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)]
  .filter((name) => !EXCLUDED.has(name));

describe('texts of the web profile pages', () => {
  it.each(pages)('/profile/%s has its keys in es, en and pt', (name) => {
    const source = readFileSync(join(PROFILE, name, 'page.tsx'), 'utf8');
    const pageNs = /useTranslation\((?:'(\w+)')?/.exec(source)?.[1] ?? 'common';
    const keys = [
      // t('key' …) with its options, up to the next t( or the end of the line.
      ...[...source.matchAll(/\bt\(\s*'([\w.]+)'([^\n]{0,60})/g)].map((m) => ({
        key: m[1]!,
        ns: /^\s*,\s*\{\s*ns: '(\w+)'/.exec(m[2]!)?.[1] ?? pageNs,
      })),
      ...[...source.matchAll(/\b\w*[kK]ey: '([a-z_]+\.[\w.]+)'/g)].map((m) => ({ key: m[1]!, ns: pageNs })),
    ];
    const missing = LANGUAGES.flatMap((language) =>
      keys.filter(({ key, ns }) => !has(locale(language, ns), key)).map(({ key, ns }) => `${language}/${ns}:${key}`),
    );
    expect([...new Set(missing)]).toEqual([]);
  });

  it('the Portuguese texts of the site have their accents', () => {
    const texts = Object.values(locale('pt', 'common').web as Tree).join('\n');
    expect(texts.match(/\b(nao|voce|codigo|seguranca|\w+[cs]oes|\w*cao|numero|emergencia|veiculo|possivel|endereco|maximo|botao|tambem)\b/gi)).toBeNull();
  });
});
