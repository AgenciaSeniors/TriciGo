// ============================================================
// The profile pages opened from «Acerca de» (About, Blog, Terms and Privacy) paint their paper from
// one edge of the phone to the other, and their header and content start at the same 20 dp (TG-7).
//
// About and Blog drew the cream paper inside a padded Screen, which left a white strip on each side,
// and the text of the legal documents started 3.5 dp to the right of its header. The blog cards were
// white in the dark theme too, with the light text that theme uses.
//
// jsdom has no layout, so the start of an element is the sum of the left paddings from the screen
// down to it: the inline ones, and the NativeWind classes, whose rem is 14 on the phone.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import AboutScreen from '../../../app/profile/about';
import BlogScreen from '../../../app/profile/blog';
import PrivacyScreen from '../../../app/profile/privacy';
import TermsScreen from '../../../app/profile/terms';
import {
  allClasses, backgroundBehind, classesOf, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';
import { startPhone } from './support/phoneAppearance';

vi.mock('react-native', async (original) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
// Native only: the documents below come from the CMS and never open it.
vi.mock('react-native-webview', () => ({ WebView: () => null }));

const GUTTER = 20;
const POST = {
  id: 'post-1', is_published: true, published_at: '2026-12-11T14:00:00Z',
  title_es: 'Guía de ruta', excerpt_es: 'Resumen del artículo', body_es: 'Primer párrafo',
};
const DOCUMENT = { title_es: 'Documento', body_es: 'Texto del documento', title_en: '', body_en: '' };

let backend: FakeSupabase;
beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/blog_posts', () => json([POST]));
  backend.onPath('/rest/v1/cms_content', (req) => restRowsResponse(req, [DOCUMENT]));
});

/** The left padding an element gives its content, in dp. */
function leftPadding(el: Element): number {
  const inline = Number.parseFloat(getComputedStyle(el).paddingLeft) || 0;
  const fromClass = classesOf(el).map((c) => /^(?:p|px|pl)-(\d+(?:\.\d+)?)$/.exec(c)?.[1]).filter(Boolean).at(-1);
  return inline + (fromClass ? Number(fromClass) * 3.5 : 0);
}

/** Where `el` starts, counted from `from` (not included) or from the edge of the screen. */
function start(el: Element, from?: Element): number {
  let total = 0;
  for (let node = el.parentElement; node && node !== from; node = node.parentElement) total += leftPadding(node);
  return total;
}

/** The panel that paints the page: the closest ancestor with its own background. */
function paper(title: Element): HTMLElement {
  const panel = title.closest<HTMLElement>('[style*="background-color"]');
  if (!panel) throw new Error('The page paints no paper');
  return panel;
}

const PAGES = [
  { name: 'About', Screen: AboutScreen, title: () => tr('profile.about_title'), content: () => tr('profile.blog'), row: true },
  { name: 'Blog', Screen: BlogScreen, title: () => tr('profile.blog'), content: () => POST.title_es, row: false },
  { name: 'Terms', Screen: TermsScreen, title: () => DOCUMENT.title_es, content: () => DOCUMENT.body_es, row: true },
  { name: 'Privacy', Screen: PrivacyScreen, title: () => DOCUMENT.title_es, content: () => DOCUMENT.body_es, row: true },
];

describe.each(PAGES)('$name', ({ Screen, title, content, row }) => {
  it.each(['light', 'dark'] as const)('paints its paper to both edges and keeps one 20 dp margin in the %s theme', async (scheme) => {
    startPhone(scheme);
    setSafeAreaInsets({ top: 47, bottom: 34 });
    await renderScreen(Screen);
    const heading = getByText(title());
    const panel = paper(heading);

    expect(hex(parseColor(panel.style.backgroundColor)!)).toBe(hex(parseColor((scheme === 'dark' ? cubanDark : cubanLight).bg.paper)!));
    expect(start(panel), 'the paper starts at the edge').toBe(0);
    // It also runs behind the home indicator: the content ends above it, once.
    const ends = [...panel.querySelectorAll('*'), panel].map((el) => Number.parseFloat(getComputedStyle(el).paddingBottom) || 0);
    expect(ends.filter((bottom) => bottom >= 34)).toHaveLength(1);
    expect(panel.contains(getByText(content()))).toBe(true);

    // The back button opens the header's row; the title comes after it.
    const back = document.querySelector(`[aria-label="${tr('back')}"]`)!;
    expect(start(back)).toBe(GUTTER);
    // A list row and a paragraph start at the margin; a card starts there and pads its own text.
    const el = getByText(content());
    const first = row ? el : el.parentElement!;
    expect(start(first)).toBe(GUTTER);
  });
});

it('centers the app name and the version by themselves, for when large text wraps them', async () => {
  await renderScreen(AboutScreen);
  for (const text of [tr('profile.driver_app_name'), tr('profile.version').split('{{')[0]!.trim()]) {
    const el = [...document.querySelectorAll('[data-nw]')].find((node) => node.children.length === 0 && node.textContent?.startsWith(text));
    expect(el, text).toBeTruthy();
    expect(classesOf(el!)).toContain('text-center');
  }
});

it.each(['light', 'dark'] as const)('keeps the text of a blog card readable on the card in the %s theme', async (scheme) => {
  startPhone(scheme);
  await renderScreen(BlogScreen);
  const nw = await compileNativewind(allClasses(document.body));
  const page = parseColor((scheme === 'dark' ? cubanDark : cubanLight).bg.paper)!;
  const card = getByText(POST.title_es).parentElement!;
  expect(card.children).toHaveLength(3);
  for (const el of card.children) {
    const bg = backgroundBehind(el, nw, scheme, page);
    const ink = over(textColor(el, nw, scheme)!.color, bg);
    expect(contrast(ink, bg), `«${el.textContent}» ${hex(ink)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
  }
});

it('leaves no blank line in a card without a summary', async () => {
  backend.onPath('/rest/v1/blog_posts', () => json([{ ...POST, excerpt_es: ' ', excerpt_en: '' }]));
  await renderScreen(BlogScreen);
  const card = getByText(POST.title_es).parentElement!;
  expect([...card.children].map((el) => el.textContent?.trim()).filter((text) => !text)).toEqual([]);
});
