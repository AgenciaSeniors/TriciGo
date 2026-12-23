// ============================================================
// TG-104, point 3 of the Android run of 18/12 (360 x 800 dp), and decision D26
// (one gutter of 20, 14 on top, the title in Bricolage bold 24, no clipped text):
// the driver's Perfil tab put 20 pt of its own inside the padded Screen, so it had
// 40 pt on each side with a white strip, and «Tu calificación» was cut in its card.
//
// jsdom lays nothing out, so the card's text box is worked out from the styles and
// compared with the width of the longest word of each label, measured with Chromium
// from the app's own Inter 11 pt (es «calificación» 59.3, en «Acceptance» 62.3,
// pt «Aceitação» 52). A label of two words wraps instead of being cut.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { rowFit, sideMargin } from '@tricigo/screen-test/brand-layout';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import ProfileScreen from '../../../app/(tabs)/profile';

// Records className, which react-native-web drops, so the margins can be read.
vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba',
  role: 'driver', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const CREAM = 'rgb(255, 251, 245)';
const LONGEST_WORD = 62.3;
const pt = (v: string) => parseFloat(v) || 0;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(DRIVER);
  useAuthStore.setState({ user: DRIVER as never, isLoading: false });
  useDriverStore.getState().setProfile({
    id: '22222222-2222-4222-8222-222222222222', user_id: DRIVER.id, status: 'approved',
    rating_avg: 4.8, acceptance_rate: 90, total_rides_completed: 12,
  } as never);
});

/** The space above `el` up to the cream page, from inline styles. */
function topSpace(el: HTMLElement, page: HTMLElement): number {
  let total = 0;
  for (let node = el.parentElement; node && node !== page.parentElement; node = node.parentElement) total += pt(node.style.paddingTop);
  return total;
}

function creamPage(from: HTMLElement): HTMLElement {
  let page: HTMLElement | null = from;
  while (page && page.style.backgroundColor !== CREAM) page = page.parentElement;
  if (!page) throw new Error('no cream page');
  return page;
}

async function showProfile() {
  await renderScreen(ProfileScreen);
  await waitFor(() => expect(screenText()).toContain('Conductor Prueba'));
}

describe('driver Perfil tab layout (TG-104)', { timeout: 30_000 }, () => {
  it('has one 20 pt gutter inside a page that runs to the edges, 14 pt on top', async () => {
    await showProfile();
    const title = getByText(tr('profile.title'));
    expect(sideMargin(title)).toBe(SCREEN_GUTTER);
    expect(sideMargin(creamPage(title)), 'white strip beside the page').toBe(0);
    expect(topSpace(title, creamPage(title))).toBe(SCREEN_HEADER_TOP);
    // The hero, the figures and the menu start where the title does.
    const row = getByText(tr('earnings.rating', { ns: 'driver' })).parentElement!.parentElement!;
    expect(sideMargin(row)).toBe(SCREEN_GUTTER);
  });

  it('writes its title in the brand type', async () => {
    await showProfile();
    const { fontFamily, fontSize, letterSpacing } = getByText(tr('profile.title')).style;
    expect([fontFamily, fontSize, letterSpacing]).toEqual(['BricolageGrotesque_700Bold', '24px', '-0.5px']);
  });

  it('keeps the same margins while the account loads', async () => {
    useAuthStore.setState({ user: DRIVER as never, isLoading: true });
    await renderScreen(ProfileScreen);
    const title = getByText(tr('profile.title'));
    expect(sideMargin(title)).toBe(SCREEN_GUTTER);
    expect(sideMargin(creamPage(title)), 'white strip beside the page').toBe(0);
    expect(topSpace(title, creamPage(title))).toBe(SCREEN_HEADER_TOP);
  });

  it.each([320, 360, 390])('at %i pt no word of the three figures is cut', async (width) => {
    await showProfile();
    const labels = [tr('earnings.rating', { ns: 'driver' }), tr('profile.acceptance_rate', { ns: 'driver' }), tr('trips_history.title', { ns: 'driver' })];
    const cards = labels.map((l) => getByText(l).parentElement as HTMLElement);
    const row = cards[0]!.parentElement as HTMLElement;
    const { available, widths } = rowFit(row, width);
    expect(available).toBe(width - 2 * SCREEN_GUTTER);
    const gaps = pt(row.style.columnGap || row.style.gap) * (cards.length - 1);
    cards.forEach((card, i) => {
      const inner = widths[i]! - gaps / cards.length - pt(card.style.paddingLeft) - pt(card.style.paddingRight);
      expect(inner, `${labels[i]} at ${width} pt`).toBeGreaterThanOrEqual(LONGEST_WORD);
      // Two words wrap to two lines: no `numberOfLines` (react-native-web draws it as nowrap or a line clamp).
      const label = getByText(labels[i]!);
      const { whiteSpace, webkitLineClamp } = window.getComputedStyle(label);
      expect([whiteSpace === 'nowrap', Boolean(webkitLineClamp)]).toEqual([false, false]);
    });
  });

  it('lets a menu label wrap instead of cutting it', async () => {
    await showProfile();
    const label = getByText(tr('trusted_contacts.title'));
    expect(window.getComputedStyle(label).whiteSpace).not.toBe('nowrap');
  });
});
