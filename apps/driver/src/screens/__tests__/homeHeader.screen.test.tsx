// ============================================================
// Driver home header (TG-110 point 3).
//
// Four pills in three heights and four backgrounds, with gaps of 2, 14 and 15 pt;
// "conductor" squeezed against a dash; and online, "C…" pushing the header down.
// Now: the logo, the bell and the status, one height, one background, one gap.
// The language lives in Settings, as for the rider.
// ============================================================

import { describe, expect, it } from 'vitest';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeHeader, HOME_HEADER_ITEM_H } from '@/components/HomeHeader';

const D = { ns: 'driver' };
const Header = (p: { isOnline: boolean }) => <HomeHeader isOnline={p.isOnline} notifEnabled />;

/** The header's pills, left to right. */
const items = () => [...document.querySelectorAll('[data-testid^="home-header-"]')] as HTMLElement[];

describe('home header', () => {
  it.each([false, true])('online %s: logo, bell and status, one height, one background, one gap', async (isOnline) => {
    await renderScreen(Header, { isOnline });
    const found = items().map((el) => el.dataset.testid);
    expect(found).toEqual(['home-header-logo', 'home-header-bell', 'home-header-status']);
    const heights = new Set(items().map((el) => getComputedStyle(el).height));
    const backgrounds = new Set(items().map((el) => getComputedStyle(el).backgroundColor));
    expect([...heights]).toEqual([`${HOME_HEADER_ITEM_H}px`]);
    expect(backgrounds.size).toBe(1);
    const row = document.querySelector('[data-testid="header-actions"]') as HTMLElement;
    expect(getComputedStyle(row).columnGap || getComputedStyle(row).gap).toBe('8px');
    expect(screenText()).toContain(isOnline ? tr('home.online', D) : tr('home.offline', D));
  });

  it('no language pill (the language is in Settings)', async () => {
    await renderScreen(Header, { isOnline: false });
    expect(document.querySelector('[data-testid="language-switcher"]')).toBeNull();
    expect(screenText()).not.toMatch(/\bES\b/);
  });

  it('"Conductor" sits apart from the logo, without a dash, on one line', async () => {
    await renderScreen(Header, { isOnline: true });
    const label = [...document.querySelectorAll('[data-testid="home-header-logo"] div[dir="auto"]')]
      .find((el) => el.textContent === tr('common.driver_label', D)) as HTMLElement;
    expect(label).toBeTruthy();
    expect(getComputedStyle(label).marginLeft).toBe('8px');
    expect(document.querySelector('[data-testid="home-header-logo-divider"]')).toBeNull();
  });
});
