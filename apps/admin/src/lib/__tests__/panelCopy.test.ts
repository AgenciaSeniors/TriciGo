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

// admin.json texts TG-155 did not rewrite (the brief adds keys and never rewrites one: other
// open work edits the file). Each screen of this task reads a new key instead; what is left here
// is either outside this task or read by no screen.
const JSON_LEFT = new Map<string, string>([
  ['users.page_description', '/users is in open PR #1545 (apps/admin/src/app/users/page.tsx), left to it'],
  ['promotions.type_bonus_hint', 'no screen reads it: /promotions reads panel_texts.promotions_type_bonus_hint'],
  ['cancellations.page_description', 'no screen reads it: /cancellations reads panel_texts.cancellations_page_description'],
  ['cancellations.signals_hint', 'no screen reads it: /cancellations/[id] reads panel_texts.cancellations_signals_hint'],
  ['platform_config.reactivation_push_enabled_help', 'no screen reads it: /settings/platform-config reads panel_texts.*'],
  ['platform_config.driver_offline_notice_enabled_help', 'no screen reads it: /settings/platform-config reads panel_texts.*'],
  ['platform_config.support_alert_enabled_help', 'no screen reads it: /settings/platform-config reads panel_texts.*'],
  ['platform_config.team_digest_enabled_help', 'no screen reads it: /settings/platform-config reads panel_texts.*'],
  ['platform_config.business_notification_email_help', 'no screen reads it: /settings/platform-config reads panel_texts.*'],
  ['platform_config.whatsapp_invite_sent', 'no screen reads it: /settings/platform-config reads panel_texts.whatsapp_invite_sent'],
]);
/** The keys a screen may still show with a dash or a fake plural: only those outside this task. */
const SHOWN_LEFT = new Set(['users.page_description']);

describe('panel copy', () => {
  it('no source text uses a dash as punctuation or a fake plural', () => {
    const hits: string[] = [];
    for (const file of files(SRC)) {
      const rel = relative(SRC, file).split(sep).join('/');
      withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
        // A defaultValue that mirrors a JSON_LEFT text stays equal to it.
        const key = line.match(/t\('([\w.]+)'/)?.[1];
        if (key && SHOWN_LEFT.has(key)) return;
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

  it('no screen reads a listed key, except those outside this task', () => {
    const src = files(SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
    const read = [...JSON_LEFT.keys()].filter((key) => src.includes(`'${key}'`) && !SHOWN_LEFT.has(key));
    expect(read).toEqual([]);
  });
});
