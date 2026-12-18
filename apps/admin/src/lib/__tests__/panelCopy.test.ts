import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import es from '../../../../../packages/i18n/src/locales/es/admin.json';

// TG-155: what the panel shows does not use a dash as punctuation, and does
// not fake a plural with "(s)"/"(es)". Comments are not read.
const SRC = join(__dirname, '..', '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The file without comments: block comments, JSX comments and // to the end of a line. */
function withoutComments(src: string): string {
  return src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, (c) => c.replace(/[^\n]/g, ''))
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ''))
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const DASH = /[\p{L}.,)] [—–] [\p{L}¿¡(]/u;
const FAKE_PLURAL = /(?<=[\s>'"`(][\p{Ll}]+)\((?:s|es)\)(?=[ .,:!?'"`<])/u;

function leaves(obj: unknown, path: string[] = []): [string, string][] {
  if (typeof obj === 'string') return [[path.join('.'), obj]];
  if (obj && typeof obj === 'object') return Object.entries(obj).flatMap(([k, v]) => leaves(v, [...path, k]));
  return [];
}

// admin.json keys TG-155 could not rewrite (other open work edits the file);
// their screens use a new key instead, or they are listed in the report.
const JSON_LEFT = new Set([
  'users.page_description', 'promotions.type_bonus_hint', 'cancellations.page_description', 'cancellations.signals_hint',
  'platform_config.reactivation_push_enabled_help', 'platform_config.driver_offline_notice_enabled_help',
  'platform_config.support_alert_enabled_help', 'platform_config.team_digest_enabled_help',
  'platform_config.business_notification_email_help', 'platform_config.whatsapp_invite_sent',
]);

describe('panel copy', () => {
  it('no source text uses a dash as punctuation or a fake plural', () => {
    const hits: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).split(sep).join('/');
      withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
        // A defaultValue that mirrors a JSON_LEFT text stays equal to it.
        const key = line.match(/t\('([\w.]+)'/)?.[1];
        if (key && JSON_LEFT.has(key)) return;
        if (DASH.test(line) || FAKE_PLURAL.test(line)) hits.push(`${rel}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('no new admin.json text does it either', () => {
    const hits = leaves(es)
      .filter(([key, text]) => (DASH.test(text) || FAKE_PLURAL.test(text)) && !JSON_LEFT.has(key))
      .map(([key]) => key);
    expect(hits).toEqual([]);
  });
});
