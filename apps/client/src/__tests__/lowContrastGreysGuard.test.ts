// ============================================================
// TG-100 guard — the light greys that measured 2.2–3.9:1 on the apps' light
// surfaces must not come back as a text colour.
//
// Scans apps/client, apps/driver and packages/ui with findLowGreys
// (lowContrastGreys.ts; its own cases are in lowContrastGreysDetector.test.ts):
// hex literals and palette tokens (`colors.neutral[500]` and lighter) in a style's
// `color:`, a palette's `text…:` key or a placeholder colour, and the classes
// `text-neutral-500` and lighter. Icons (`color=` props), borders, backgrounds and
// dark-theme branches are not matched. Every use that stays has a reason
// below: it sits on a fixed dark surface, or it is a known follow-up.
// A new use fails; an entry that no longer matches anything fails too.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLowGreys } from './lowContrastGreys';

const REPO = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];

/**
 * Each use that may stay, by the style object or the classes it is part of, and why. One entry is one use: the same
 * grey in another style of the file, or a second copy of the same style, is a new one.
 */
const ALLOWED: Array<{ file: string; within: string; reason: string }> = [
  { file: 'apps/client/src/components/UnreadBadge.tsx', within: "{ fontFamily: 'BricolageGrotesque_700Bold', fontSize: 10, lineHeight: 12, color: '#FFFBF5' }", reason: 'cream on the brand\'s orange: the unread count' },
  { file: 'apps/client/app/(tabs)/index.tsx', within: "{ fontFamily: 'BricolageGrotesque_700Bold', fontSize: 15, color: '#FFFBF5' }", reason: 'cream on the brand\'s orange: the avatar' },
  { file: 'apps/client/app/(tabs)/index.tsx', within: "{ fontFamily: 'JetBrainsMono_600SemiBold', fontSize: 10, letterSpacing: 0.5, color: '#FFFBF5', }", reason: 'cream on the brand\'s orange: the button of an announcement' },
  { file: 'apps/client/app/profile/recurring-rides.tsx', within: 'text-neutral-400 dark:text-neutral-500 mt-3 text-center', reason: 'follow-up: recurring rides are behind recurring_rides_enabled (off)' },
  { file: 'apps/client/app/profile/recurring-rides.tsx', within: 'text-sm text-neutral-400 dark:text-neutral-500 mt-1 text-center', reason: 'follow-up: recurring rides are behind recurring_rides_enabled (off)' },
  { file: 'apps/client/app/profile/recurring-rides.tsx', within: 'text-neutral-400', reason: 'follow-up: recurring rides are behind recurring_rides_enabled (off)' },
  { file: 'apps/client/app/profile/recurring-rides.tsx', within: 'text-xs text-neutral-400 dark:text-neutral-500 mb-2', reason: 'follow-up: recurring rides are behind recurring_rides_enabled (off)' },
  { file: 'apps/client/src/components/AcceptedDriverCard.tsx', within: '{ color: colors.neutral[400], fontSize: 14, marginBottom: 16, }', reason: 'the subtitle, on the card\'s fixed rgba(17,17,17,0.97)' },
  { file: 'apps/client/src/components/AcceptedDriverCard.tsx', within: "{ color: colors.neutral[300], fontSize: 13, fontWeight: '600', }", reason: 'the rating, on the card\'s fixed rgba(17,17,17,0.97)' },
  { file: 'apps/client/src/components/AcceptedDriverCard.tsx', within: '{ color: colors.neutral[400], fontSize: 12, }', reason: 'the vehicle, on the card\'s fixed rgba(17,17,17,0.97)' },
  { file: 'apps/client/src/components/NetopiaCheckout.tsx', within: "{ bg: cubanDark.bg.paper, header: cubanDark.bg.elev1, orange: colors.brand.orange, orangeSoft: 'rgba(255,77,0,0.14)', orangeBorder: 'rgba(255,77,0,0.35)', textPrimary: cubanDark.ink.primary, textSecondary: cubanDark.ink.secondary, textMuted: cubanDark.ink.subtle, borderSubtle: 'rgba(255,255,255,0.07)', chipBg: 'rgba(255,255,255,0.06)', success: colors.success.DEFAULT, error: colors.error.DEFAULT, errorSoft: 'rgba(239,68,68,0.14)', }", reason: 'the shield icon beside the footer, on the checkout\'s fixed navy (6.7:1)' },
  { file: 'apps/client/src/components/NetopiaCheckout.tsx', within: '{ color: colors.neutral[400], fontSize: 12 }', reason: 'footer on the checkout\'s fixed navy, cubanDark.bg.paper' },
  { file: 'apps/driver/app/(tabs)/index.tsx', within: "{ color: '#9ca3af', fontSize: 11, fontFamily: 'Inter', marginTop: 2, }", reason: 'the omega banner, a fixed dark surface (7–8:1)' },
  { file: 'apps/driver/app/(tabs)/index.tsx', within: "{ fontSize: 11, color: '#9ca3af', fontFamily: 'Inter', fontWeight: '500', marginTop: 6, marginBottom: 3, }", reason: 'the label of a figure, on its fixed rgba(20,20,30,0.85) (7:1 or more)' },
  { file: 'apps/driver/app/(tabs)/index.tsx', within: "{ fontSize: 14, fontWeight: '600', fontFamily: 'Inter', color: '#9ca3af', }", reason: 'the break button, on its fixed rgba(20,20,30,0.6) (7:1 or more)' },
  { file: 'apps/driver/app/(tabs)/profile.tsx', within: "{ bg: '#262D40', color: '#B7C4CF' }", reason: 'the silver tier of the dark theme, on its own #262D40 (7.7:1)' },
  { file: 'apps/driver/src/components/chat/ChatBubble.tsx', within: "{ color: '#F1F1F3', }", reason: 'otherTextDark, on the dark bubble' },
  { file: 'apps/driver/src/components/chat/ChatInput.tsx', within: "{ color: cubanDark.ink.primary, }", reason: 'quickReplyTextDark on the navy composer, measured by chatComposer.screen.test.tsx' },
  { file: 'apps/driver/src/components/chat/ChatInput.tsx', within: "{ backgroundColor: cubanDark.bg.elev1, borderColor: 'rgba(255,255,255,0.08)', color: cubanDark.ink.primary, }", reason: 'textInputDark, on its own navy, cubanDark.bg.elev1' },
  { file: 'apps/driver/src/components/HomeHeader.tsx', within: "{ fontSize: 11, lineHeight: 13, fontWeight: '600', fontFamily: 'Inter', color: '#C9CDD4', }", reason: '"Conductor", on the pill\'s own dark background (10:1 or more)' },
  { file: 'apps/driver/src/components/NetopiaCheckout.tsx', within: "{ bg: cubanDark.bg.paper, header: cubanDark.bg.elev1, orange: colors.brand.orange, orangeSoft: 'rgba(255,77,0,0.14)', orangeBorder: 'rgba(255,77,0,0.35)', textPrimary: cubanDark.ink.primary, textSecondary: cubanDark.ink.secondary, textMuted: cubanDark.ink.subtle, borderSubtle: 'rgba(255,255,255,0.07)', chipBg: 'rgba(255,255,255,0.06)', success: colors.success.DEFAULT, error: colors.error.DEFAULT, errorSoft: 'rgba(239,68,68,0.14)', }", reason: 'the shield icon beside the footer, on the checkout\'s fixed navy (6.7:1)' },
  { file: 'apps/driver/src/components/NetopiaCheckout.tsx', within: '{ color: colors.neutral[400], fontSize: 12 }', reason: 'footer on the checkout\'s fixed navy, cubanDark.bg.paper' },
  { file: 'packages/ui/src/StatusBadge.tsx', within: 'ml-1 text-neutral-400', reason: 'follow-up: the neutral badge on bg-neutral-700/60' },
];

/**
 * The driver's files whose surfaces are always dark, whatever the theme of the phone: the login, the registration,
 * the offer and the trip. The inks made for them (`midnightEmber.map.text`) may be there and in no other file, and
 * not on a light background that the file itself paints. A new file is added here with a look at its surfaces.
 */
const DARK_PANELS = [
  'apps/driver/app/(auth)/email-login.tsx',
  'apps/driver/app/(auth)/login.tsx',
  'apps/driver/app/onboarding/documents.tsx',
  'apps/driver/app/onboarding/pending.tsx',
  'apps/driver/app/onboarding/personal-info.tsx',
  'apps/driver/app/onboarding/review.tsx',
  'apps/driver/app/onboarding/vehicle-info.tsx',
  'apps/driver/app/refer/[code].tsx',
  'apps/driver/app/wallet/recharge.tsx',
  'apps/driver/src/components/DeliveryPhotoSheet.tsx',
  'apps/driver/src/components/DriverTripView.tsx',
  'apps/driver/src/components/ExcessDistanceSheet.tsx',
  'apps/driver/src/components/IncomingRideCard.tsx',
  'apps/driver/src/components/RiderRatingSheet.tsx',
  'apps/driver/src/components/offer/OfferPackageSummary.tsx',
  'apps/driver/src/components/onboarding/SwitchAccountFooter.tsx',
  'apps/driver/src/components/trip/DeliveryDetailsCard.tsx',
  'apps/driver/src/components/trip/FinishRideBanner.tsx',
  'apps/driver/src/components/trip/FinishRideSheet.tsx',
  'apps/driver/src/components/trip/ParcelCard.tsx',
  'apps/driver/src/components/trip/RiderInfoCard.tsx',
  'apps/driver/src/components/trip/RiderPreferencesChips.tsx',
  'apps/driver/src/components/trip/RouteInfoCard.tsx',
  'apps/driver/src/components/trip/TripCompleteView.tsx',
  'apps/driver/src/components/trip/TripOffShift.tsx',
  'apps/driver/src/components/trip/TripStepper.tsx',
  'apps/driver/src/components/trip/WaitTimer.tsx',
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

interface Use {
  file: string;
  line: number;
  text: string;
  within: string;
}

function usesIn(file: string, source: string): Use[] {
  return findLowGreys(source, { darkPanel: DARK_PANELS.includes(file) }).map((h) => ({ file, line: source.slice(0, h.index).split('\n').length, text: h.text, within: h.within }));
}

/** The uses no entry covers, and the entries left without a use. Each entry covers one. */
function compare(uses: Use[], allowed = ALLOWED) {
  const stale = [...allowed];
  const unexpected = uses.filter((u) => {
    const i = stale.findIndex((a) => a.file === u.file && a.within === u.within);
    if (i >= 0) stale.splice(i, 1);
    return i < 0;
  });
  return { unexpected: unexpected.map((u) => `${u.file}:${u.line}  ${u.text}  in  ${u.within}`), stale };
}

describe('TG-100 low-contrast greys guard', () => {
  const all = ROOTS.flatMap((root) => files(join(REPO, root)))
    .flatMap((path) => usesIn(relative(REPO, path).replace(/\\/g, '/'), readFileSync(path, 'utf8')));

  it('no light grey below 4.5:1 is used as a text colour', () => {
    expect(compare(all).unexpected).toEqual([]);
  });

  it('every allowlist entry still matches something', () => {
    expect(compare(all).stale).toEqual([]);
  });

  it.each(DARK_PANELS)('%s is in the list of dark panels because it uses their inks', (file) => {
    const hits = findLowGreys(readFileSync(join(REPO, file), 'utf8'));
    expect(hits.some((h) => /midnightEmber(?:\.map|Map)\.text\./.test(h.within))).toBe(true);
  });

  // Cycle 5, round 1 (R2): an entry used to allow the grey in the whole file.
  it('an allowed grey in another style of the same file is a new use', () => {
    const file = 'apps/driver/app/(tabs)/index.tsx';
    const source = readFileSync(join(REPO, file), 'utf8');
    const more = `${source}\nconst More = () => <Text style={{ backgroundColor: '#fff', color: '#9ca3af' }}>x</Text>;\n`;
    const { unexpected } = compare([...all.filter((u) => u.file !== file), ...usesIn(file, more)]);
    expect(unexpected).toHaveLength(1);
    expect(unexpected[0]).toContain("{ backgroundColor: '#fff', color: '#9ca3af' }");
  });

  it.each(ALLOWED.map((a) => [a.file, a.within] as const))('a second copy of what %s allows is a new use: %s', (file, within) => {
    const use = all.find((u) => u.file === file && u.within === within)!;
    expect(compare([...all, use]).unexpected).toHaveLength(1);
  });
});
