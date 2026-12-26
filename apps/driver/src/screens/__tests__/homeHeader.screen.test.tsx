// ============================================================
// Driver home header (TG-110 point 3).
//
// Four pills in three heights and four backgrounds, with gaps of 2, 14 and 15 pt;
// "conductor" squeezed against a dash; and online, "C…" pushing the header down.
// Now: the logo, the language, the bell and the status, one height, one background, one gap.
// TG-8 put the role under the wordmark and made the language a round button like the bell.
// ============================================================

import { describe, expect, it } from 'vitest';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeHeader, HOME_HEADER_ITEM_H } from '@/components/HomeHeader';

const D = { ns: 'driver' };
const Header = (p: { isOnline: boolean }) => <HomeHeader isOnline={p.isOnline} notifEnabled />;

const part = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
const language = () => getButton(`${tr('onboarding.language', D)}, ES`);

describe('home header', () => {
  it.each([false, true])('online %s: logo, language, bell and status, one height, one background, one gap', async (isOnline) => {
    await renderScreen(Header, { isOnline });
    const row = part('header-actions');
    const items = [part('home-header-logo'), language(), part('home-header-bell'), part('home-header-status')];
    // Side by side, in that order, and nothing else.
    expect([...row.parentElement!.children]).toEqual([items[0], row]);
    expect([...row.children].map((child) => items.findIndex((item) => child.contains(item)))).toEqual([1, 2, 3]);
    expect(new Set(items.map((el) => getComputedStyle(el).height))).toEqual(new Set([`${HOME_HEADER_ITEM_H}px`]));
    expect(new Set(items.map((el) => getComputedStyle(el).backgroundColor)).size).toBe(1);
    for (const gaps of [row, row.parentElement!]) expect(getComputedStyle(gaps).columnGap || getComputedStyle(gaps).gap).toBe('8px');
    // Off shift, only the dot: the words are for a screen reader and in the sheet (TG-389).
    expect(items[3]!.textContent).toBe(isOnline ? tr('home.online', D) : '');
    expect(items[3]!.getAttribute('aria-label')).toBe(isOnline ? tr('home.online', D) : tr('home.offline', D));
  });

  it('"Conductor" sits under the wordmark, without a dash, on one line', async () => {
    await renderScreen(Header, { isOnline: true });
    const [wordmark, label, ...rest] = [...part('home-header-logo').children] as HTMLElement[];
    expect(getComputedStyle(part('home-header-logo')).flexDirection).toBe('column');
    expect(getComputedStyle(wordmark!).width).toBe('76px');
    expect(label!.textContent).toBe(tr('common.driver_label', D));
    expect(getComputedStyle(label!).whiteSpace).toBe('nowrap');
    expect(rest).toEqual([]);
  });
});
