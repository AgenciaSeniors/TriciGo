// ============================================================
// TG-100 guard — the light greys that measured 2.2–3.9:1 on the apps' light
// surfaces must not come back as a text colour.
//
// Scans apps/client, apps/driver and packages/ui with findLowGreys
// (lowContrastGreys.ts; its own cases are in lowContrastGreysDetector.test.ts):
// hex literals and palette tokens (`colors.neutral[500]` and lighter) in a style's
// `color:`, a palette's `text…:` key or a placeholder colour, and the classes
// `text-neutral-500` and lighter. Icons (`color=` props), borders, backgrounds and
// dark-theme branches are not matched. Every hit that stays has a reason
// below: it sits on a fixed dark surface, or it is a known follow-up.
// A new hit fails; an entry that no longer matches anything fails too.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLowGreys } from './lowContrastGreys';

const REPO = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];

/** `file` + a substring of the matched text → why it may stay. */
const ALLOWED: Array<{ file: string; match: string; reason: string }> = [
  { file: 'apps/client/src/components/AcceptedDriverCard.tsx', match: 'colors.neutral[', reason: 'subtitle, rating and vehicle on the card\'s fixed rgba(17,17,17,0.97)' },
  { file: 'apps/client/app/(tabs)/index.tsx', match: "'#FFFBF5'", reason: 'cream on the brand\'s oranges: the unread count, the avatar and the button of an announcement' },
  { file: 'apps/client/app/notifications/index.tsx', match: "'#6b7280'", reason: 'the icon of a category, not a text (3:1)' },
  { file: 'apps/client/src/components/NetopiaCheckout.tsx', match: 'colors.neutral[400]', reason: 'footer on the checkout\'s fixed #0d0d1a' },
  { file: 'apps/driver/src/components/NetopiaCheckout.tsx', match: 'colors.neutral[400]', reason: 'footer on the checkout\'s fixed #0d0d1a' },
  { file: 'apps/driver/app/(tabs)/index.tsx', match: "'#9ca3af'", reason: 'offline pill, omega banner and break button: fixed dark surfaces (7–8:1)' },
  { file: 'apps/driver/app/(tabs)/profile.tsx', match: "'#B7C4CF'", reason: 'the silver tier of the dark theme, on its own #262D40 (7.7:1)' },
  { file: 'apps/driver/src/components/chat/ChatInput.tsx', match: "'#D1D5DB'", reason: 'quickReplyTextDark, on the dark sheet of the chat (11:1)' },
  { file: 'apps/driver/src/components/chat/ChatInput.tsx', match: "'#F1F1F3'", reason: 'textInputDark, on its own #1c1c24' },
  { file: 'apps/driver/src/components/chat/ChatBubble.tsx', match: "'#F1F1F3'", reason: 'otherTextDark, on the dark bubble' },
  { file: 'apps/driver/app/notifications/index.tsx', match: "'#6b7280'", reason: 'the icon of a category, not a text (3:1)' },
  { file: 'apps/client/app/profile/recurring-rides.tsx', match: 'text-neutral-400', reason: 'follow-up: recurring rides are behind recurring_rides_enabled (off)' },
  { file: 'packages/ui/src/StatusBadge.tsx', match: 'text-neutral-400', reason: 'follow-up: the neutral badge on bg-neutral-700/60' },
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
      for (const h of findLowGreys(source)) found.push({ file, line: at(h.index), text: h.text });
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
