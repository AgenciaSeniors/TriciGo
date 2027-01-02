// ============================================================
// Nothing the web can show about a ride for someone else speaks to whoever booked it as if they
// traveled (TG-10): not "tu conductor", nor "¿Llegaste a tu destino?", in es, en or pt.
//
// The third review of the pull request found the third round of texts like that. So this reads every
// page of the web as it runs with `requester_rides_along = false` (helpers/guestRideReach.ts), takes
// every key it can show and looks at the three texts. A new screen, a new notice or a new branch that
// forgets to ask who travels fails here, whoever writes it and whatever state it needs.
//
// To fix a failure: a text that serves both ("El conductor canceló") needs no question at all. If it is
// about being there ("¿Tu conductor está aquí?"), put it in a branch that asks who travels, with its
// own text for whoever booked.
// ============================================================

import { readFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resources } from '@tricigo/i18n/config';
import { sourceFiles } from '@tricigo/screen-test/i18n-keys';
import { guestRideKeys, type ShownKey } from './helpers/guestRideReach';
import { TRAVELER_WORDS } from './helpers/travelerWords';

const root = join(__dirname, '..', '..');
const packages = {
  '@tricigo/utils': join(root, '../../packages/utils/src/index.ts'),
  '@tricigo/api': join(root, '../../packages/api/src/index.ts'),
};
const LANGUAGES = ['es', 'en', 'pt'] as const;
const PLURAL = /_(?:zero|one|two|few|many|other)$/;

/** Texts about rides in general, or about one that cannot be for someone else. Each with its reason. */
const GENERAL: Record<string, string> = {
  'common:schedule.cancel_refused': 'a ride for someone else is never for later (allowsGuestRide)',
  'common:schedule.live_searching': 'a ride for someone else is never for later (allowsGuestRide)',
  'common:schedule.live_taken': 'a ride for someone else is never for later (allowsGuestRide)',
  'common:web.recurring_pickup_ph': 'a ride for someone else never repeats: it is never for later',
  'common:preferences.desc': 'the settings page, before any ride',
  'common:profile.faq_a1': 'a general question of the help page',
  'web:home.how_step1_title': 'the home page for visitors',
  'web:home.hero_title_1': 'the public passenger headline before a booking',
  'web:home.hero_subtitle': 'the public passenger introduction before a booking',
  'web:home.partner_discount_badge': 'a place with a discount, before any ride',
  'web:help.q5_question': 'a general question of the help page',
  'web:support.faq_a1': 'a general question of the support page',
  'web:support.faq_q4': 'a general question of the support page',
  'web:privacy.sharing_text': 'the privacy policy',
  'web:track.cta_book': 'invites whoever opened a shared link to a ride of their own',
};

/** A key built from one variable only says its section here; the code says more. */
const BUILT_KEYS: Record<string, string> = {
  // code.toLowerCase().replace('referral_', 'referral_error_')
  'src/app/profile/referral/page.tsx|profile.': 'profile.referral_error_',
};

type Texts = Map<string, string>;
const texts = Object.fromEntries(LANGUAGES.map((lng) => {
  const flat: Texts = new Map();
  const add = (node: unknown, path: string) => {
    if (typeof node === 'string') flat.set(path, node);
    else for (const [k, v] of Object.entries(node as object)) add(v, path ? `${path}${path.endsWith(':') ? '' : '.'}${k}` : k);
  };
  for (const [ns, dict] of Object.entries((resources as unknown as Record<string, Record<string, unknown>>)[lng]!)) add(dict, `${ns}:`);
  return [lng, flat];
})) as Record<(typeof LANGUAGES)[number], Texts>;
const allKeys = [...texts.es.keys()];

/** The entries of the locale files that a key of the code can show. */
function entriesOf(k: ShownKey): string[] {
  const text = (k.template && BUILT_KEYS[`${k.file}|${k.text}`]) || k.text;
  for (const ns of k.ns ? [k.ns] : [...new Set([...k.fileNs, 'web', 'common'])]) {
    const id = `${ns}:${text}`;
    const found = allKeys.filter((key) => (k.template ? key.startsWith(id) : key === id || key.replace(PLURAL, '') === id));
    if (found.length > 0) return found;
  }
  return [];
}

const pages = sourceFiles(join(root, 'src/app'))
  .map((path) => path.slice(root.length + 1).replaceAll('\\', '/'))
  .filter((file) => /\/(?:page|layout|error|not-found)\.tsx$/.test(file));
const reach = guestRideKeys(pages, { root, packages });
const shown = new Map<string, Set<string>>();
for (const k of reach.keys) {
  for (const entry of entriesOf(k)) shown.set(entry, (shown.get(entry) ?? new Set()).add(`${k.file}:${k.line}`));
}

describe('the texts of a ride for someone else, in every page of the web (TG-10)', () => {
  it.each(LANGUAGES)('none speaks to whoever booked it as if they traveled (%s)', (lng) => {
    const wrong = [...shown].flatMap(([entry, where]) => {
      const text = texts[lng].get(entry);
      return text && !(entry in GENERAL) && TRAVELER_WORDS[lng].test(text) ? [`${entry} «${text}» in ${[...where].join(', ')}`] : [];
    });
    expect(wrong).toEqual([]);
  });

  it.each(['web:home.hero_title_1', 'web:home.hero_subtitle'])('keeps %s exclusive to the public opening', (entry) => {
    const files = new Set([...shown.get(entry) ?? []].map((location) => location.split(':')[0]));
    expect(files).toEqual(new Set(['src/components/coast/CoastHero.tsx']));
  });

  it('lists as general only texts that are shown and that would fail', () => {
    const idle = Object.keys(GENERAL).filter((entry) => !shown.has(entry) || !LANGUAGES.some((lng) => TRAVELER_WORDS[lng].test(texts[lng].get(entry) ?? '')));
    expect(idle).toEqual([]);
  });

  // A walk that lost its way would pass everything above.
  it('goes through every file that asks who travels', () => {
    const asking = sourceFiles(join(root, 'src')).filter((path) => readFileSync(path, 'utf8').includes('requester_rides_along'))
      .map((path) => path.slice(root.length + 1).replaceAll('\\', '/'));
    expect(asking.length).toBeGreaterThan(5);
    expect(reach.files).toEqual(expect.arrayContaining(['src/app/book/BookingMap.tsx', 'src/app/track/TrackingMap.tsx']));
    expect(asking.filter((file) => !reach.files.includes(file))).toEqual([]);
    expect(shown.size).toBeGreaterThan(1500);
  });

  it('knows which branch runs', () => {
    // The same places, one text for each reader.
    for (const guest of ['web:guest_ride.arrival_title', 'web:track.finish_title_guest', 'web:track.step_en_route_guest', 'web:track.share_message_guest', 'web:chat.quick_guest_wait']) {
      expect([...shown.keys()]).toContain(guest);
    }
    for (const own of ['web:track.gps_check_title', 'web:track.finish_title', 'web:track.step_en_route', 'common:web.share_trip_message', 'web:chat.quick_on_my_way', 'web:track.your_driver']) {
      expect(texts.es.has(own)).toBe(true);
      expect([...shown.keys()]).not.toContain(own);
    }
  });
});

describe('the walk itself', () => {
  /** The keys of `src/page.tsx`, with the files given. */
  function keysOf(files: Record<string, string>): string[] {
    const dir = mkdtempSync(join(tmpdir(), 'guest-reach-'));
    try {
      for (const [file, source] of Object.entries(files)) {
        mkdirSync(join(dir, file, '..'), { recursive: true });
        writeFileSync(join(dir, file), source);
      }
      return guestRideKeys(['src/page.tsx'], { root: dir, packages: {} }).keys.map((k) => k.text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const page = (body: string, before = '') => ({
    'src/page.tsx': `${before}\nexport default function Page({ ride, guest, name, reader }) { const { t } = useTranslation('web'); ${body} }`,
  });

  it.each([
    ['a text without the question', "return t('a.own');", ['a.own']],
    ['guest ? : ', "return guest ? t('a.guest') : t('a.own');", ['a.guest']],
    ['!guest ? : ', "return !guest ? t('a.own') : t('a.guest');", ['a.guest']],
    ['the flag of the ride', "return ride?.requester_rides_along !== false ? t('a.own') : t('a.guest');", ['a.guest']],
    ['a const with the answer', "const mine = ride.requester_rides_along !== false; return mine ? t('a.own') : t('a.guest');", ['a.guest']],
    ['who reads the status', "return reader.kind === 'rider' ? t('a.own') : t('a.guest');", ['a.guest']],
    ['another question first', "return name ? t('a.named') : guest ? t('a.guest') : t('a.own');", ['a.named', 'a.guest']],
    ['a question it cannot answer', "return name ? t('a.named') : t('a.own');", ['a.named', 'a.own']],
    ['&&', "return <p>{!guest && t('a.own')}{guest && t('a.guest')}</p>;", ['a.guest']],
    ['if and return', "if (guest) return t('a.guest'); return t('a.own');", ['a.guest']],
    ['if and else', "if (!guest) { return t('a.own'); } else { return t('a.guest'); }", ['a.guest']],
    ['a key picked inside the call', "return t(name ? 'a.pickup' : 'a.destination');", ['a.pickup', 'a.destination']],
    ['a key in a constant', 'return t(TEXTS[name]);', ['a.constant'], "const TEXTS = { x: 'a.constant' };"],
    ['a built key', 'return t(`a.status_${name}`);', ['a.status_']],
  ])('%s', (_what, body, expected, before = '') => {
    expect(keysOf(page(body as string, before as string))).toEqual(expected);
  });

  it('follows a component loaded with import()', () => {
    expect(keysOf({
      ...page('return <Map />;', "const Map = dynamic(() => import('./map'), { ssr: false });"),
      'src/map.tsx': "const HINT = 'b.hint';\nexport default function Map({ guest }) { return guest ? t('b.guest') : t(HINT); }",
    })).toEqual(['b.hint', 'b.guest']);
  });

  it('follows components and helpers into other files, and only the ones that are shown', () => {
    expect(keysOf({
      ...page("return <div>{guest ? <Theirs /> : <Mine />}<Both text={help(t)} /></div>;", "import { Mine, Theirs } from './cards'; import { Both } from '@/both'; import { help } from './help';"),
      'src/cards.tsx': "export function Mine() { return t('b.mine'); }\nexport function Theirs() { return t('b.theirs'); }",
      'src/both.tsx': "export { Both } from './real';",
      'src/real.tsx': "export const Both = () => t('b.both');",
      'src/help.ts': "export const help = (t) => t('b.help');\nexport const unused = (t) => t('b.unused');",
    }).sort()).toEqual(['b.both', 'b.help', 'b.theirs']);
  });
});
