// ============================================================
// TG-100 guard — the light greys that measured 2.2–3.9:1 on the apps' light
// surfaces must not come back as a text colour.
//
// Scans apps/client, apps/driver and packages/ui for `#A3A3A3`, `#9CA3AF`,
// `#999`, `#888`, `#94A3B8`, `#6B7F8F` and `#737373` (and `colors.neutral[300|400]`
// as the light colour of a placeholder) written as `color`, `placeholderTextColor` or a palette's
// `text*` key. Backgrounds, borders and dots are not matched. Every hit that
// stays has a reason below: it is the dark branch of a ternary, it sits on a
// fixed dark surface, or it is an icon (3:1 is enough for icons).
// A new hit fails; an entry that no longer matches anything fails too.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];

const GREY = String.raw`#(?:a3a3a3|9ca3af|999999|999|888888|888|94a3b8|6b7f8f|737373)\b`;
const TEXT_PROP = String.raw`(?:\bcolor|placeholderTextColor|\btext(?:Subtle|Faint|Muted))`;
const LITERAL = new RegExp(String.raw`${TEXT_PROP}\s*[:=]\s*\{?[^,;}\n]{0,80}?['"]${GREY}['"]`, 'gi');
const PLACEHOLDER = /placeholderTextColor=\{([^}\n]*)\}/g;
/** The light branch of `isDark ? dark : light` (or the whole expression). */
const lightBranch = (expr: string) => expr.split(/\s+:\s+/).at(-1)!;

/** `file` + a substring of the matched text → why it may stay. */
const ALLOWED: Array<{ file: string; match: string; reason: string }> = [
  { file: 'apps/client/app/notifications/index.tsx', match: "isDark ? '#9CA3AF'", reason: 'dark branch of an icon colour' },
  { file: 'apps/client/src/components/RideActiveView.tsx', match: "isDark ? '#9CA3AF'", reason: 'dark branch' },
  { file: 'apps/client/src/components/DriverProfileScreen.tsx', match: 'color="#9CA3AF"', reason: 'icons (car, flag): 3:1 rule, listed as a follow-up' },
  { file: 'apps/client/src/components/FareSplitSheet.tsx', match: "'#888'", reason: 'icon, 3.5:1 on white (icons need 3:1)' },
  { file: 'apps/client/src/components/RideCompleteView.tsx', match: "'#888888'", reason: 'icons (people, chevrons), 3.5:1 on white' },
  { file: 'apps/driver/app/(tabs)/index.tsx', match: "'#9ca3af'", reason: 'offline pill, omega banner and break button: fixed dark surfaces (7–8:1)' },
  { file: 'apps/driver/src/components/vehicle/PlateField.tsx', match: "variant === 'dark' ? '#A3A3A3'", reason: 'icon; dark branch #A3A3A3, light #737373 at 4.7:1' },
  { file: 'packages/ui/src/Avatar.tsx', match: 'color="#9ca3af"', reason: 'placeholder avatar icon, TG-104' },
  { file: 'packages/ui/src/HistoryFilters.tsx', match: "dark ? '#9ca3af'", reason: 'dark branch' },
  { file: 'packages/ui/src/ServiceTypeCard.tsx', match: "'dark' ? '#9ca3af'", reason: 'dark branch of an icon' },
];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

interface Hit {
  file: string;
  line: number;
  text: string;
}

function hits(): Hit[] {
  const found: Hit[] = [];
  for (const root of ROOTS) {
    for (const path of files(join(REPO, root))) {
      const file = relative(REPO, path).replace(/\\/g, '/');
      const source = readFileSync(path, 'utf8');
      const at = (index: number) => source.slice(0, index).split('\n').length;
      for (const m of source.matchAll(LITERAL)) found.push({ file, line: at(m.index), text: m[0] });
      for (const m of source.matchAll(PLACEHOLDER)) {
        if (/colors\.neutral\[(?:300|400)\]/.test(lightBranch(m[1]!))) found.push({ file, line: at(m.index), text: m[0] });
      }
    }
  }
  return found;
}

describe('TG-100 low-contrast greys guard', () => {
  const all = hits();

  it('no light grey below 4.5:1 is used as a text colour', () => {
    const unexpected = all
      .filter((h) => !ALLOWED.some((a) => a.file === h.file && h.text.includes(a.match)))
      .map((h) => `${h.file}:${h.line}  ${h.text}`);
    expect(unexpected).toEqual([]);
  });

  it('every allowlist entry still matches something', () => {
    const stale = ALLOWED.filter((a) => !all.some((h) => h.file === a.file && h.text.includes(a.match)));
    expect(stale).toEqual([]);
  });
});
