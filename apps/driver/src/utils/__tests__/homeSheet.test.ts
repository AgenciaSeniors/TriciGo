import { describe, expect, it } from 'vitest';
import {
  HOME_SHEET_HANDLE_H,
  homeMapInsets,
  homeSheetHeightAt,
  homeSheetSnapPoints,
} from '../homeSheet';
import { reliableRideNet } from '../lastRideEarning';

// A 360x800 phone: status bar 24, header 60, tab bar 64 + 0 inset.
const sizes = { containerH: 736, topInset: 84 };

describe('home sheet heights (TG-110 point 1)', () => {
  it('opens at the height of what it must show, not at a fixed percentage', () => {
    const [lowest] = homeSheetSnapPoints({ ...sizes, peekH: 150, footerH: 76 });
    expect(lowest).toBe(HOME_SHEET_HANDLE_H + 150 + 76);
    const [taller] = homeSheetSnapPoints({ ...sizes, peekH: 230, footerH: 76 });
    expect(taller).toBe(HOME_SHEET_HANDLE_H + 230 + 76);
  });

  it('never goes over the room below the header', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 2000, footerH: 76 });
    const room = sizes.containerH - sizes.topInset;
    for (const p of points) expect(p).toBeLessThanOrEqual(room);
  });

  it('can still be pulled up for the rest', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 150, footerH: 76 });
    expect(points).toHaveLength(2);
    expect(points[1]).toBeGreaterThan(points[0]!);
  });

  it('before it is measured, it opens at 45 % of the room below the header', () => {
    const [lowest] = homeSheetSnapPoints({ ...sizes, peekH: 0, footerH: 0 });
    expect(lowest).toBe(Math.round((sizes.containerH - sizes.topInset) * 0.45));
  });

  it('the height at an index is the snap point', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 150, footerH: 76 });
    expect(homeSheetHeightAt(points, 0)).toBe(points[0]);
    expect(homeSheetHeightAt(points, 1)).toBe(points[1]);
    expect(homeSheetHeightAt(points, -1)).toBe(0);
  });

  it('the camera and the recenter button clear the sheet and the map under the tab bar', () => {
    // The map is window-tall (800); the screen above the tab bar is 736.
    const insets = homeMapInsets({ windowH: 800, containerH: 736, topInset: 84, sheetH: 250 });
    expect(insets.paddingBottom).toBe(250 + 64);
    expect(insets.recenterBottom).toBe(250 + 64 + 16);
    expect(insets.paddingTop).toBe(84);
  });
});

describe('the last ride on the home (TG-110 point 2)', () => {
  const paid = { status: 'completed', final_fare_cup: 2600, commission_amount: 390, tip_amount: 0 };
  it('is the fare less the commission the server charged, plus the tip', () => {
    expect(reliableRideNet(paid)).toBe(2210);
    expect(reliableRideNet({ ...paid, tip_amount: 100 })).toBe(2310);
  });
  it('is nothing without the charged fare or the commission snapshot', () => {
    expect(reliableRideNet({ ...paid, final_fare_cup: null })).toBeNull();
    expect(reliableRideNet({ ...paid, commission_amount: null })).toBeNull();
    expect(reliableRideNet({ ...paid, commission_amount: undefined })).toBeNull();
  });
  // TG-36: the same sum as «Hoy», so the ride never shows two nets.
  it('has what TriciGo paid for a promotion, and is nothing while that is not known', () => {
    const promo = { ...paid, discount_amount_cup: 500, shared_ride_discount_cup: 0 };
    expect(reliableRideNet({ ...promo, promo_subsidy_cup: 425 })).toBe(2635);
    expect(reliableRideNet({ ...promo, promo_subsidy_cup: 0 })).toBe(2210);
    expect(reliableRideNet({ ...promo, promo_subsidy_cup: null })).toBeNull();
    expect(reliableRideNet(promo)).toBeNull();
    // Nothing is paid back for the shared-ride discount: there is nothing to ask.
    expect(reliableRideNet({ ...paid, discount_amount_cup: 140, shared_ride_discount_cup: 140 })).toBe(2210);
  });
  it('is nothing for a ride that was not charged', () => {
    expect(reliableRideNet({ ...paid, status: 'canceled' })).toBeNull();
    expect(reliableRideNet(null)).toBeNull();
  });
});

// ============================================================
// TG-110 m2 B5: the auto-navigation countdown in the pinned footer never takes the room the day's
// numbers need. The full banner when it fits with the summary under the map reserve, a compact
// one-row countdown when only that fits, and no auto-navigation at all when neither does.
// Heights are the online sheet's real ones: summary card ~96, the Pausar/Desconectar row 48,
// the full banner ~96 and the compact row ~52; ×1.3 for enlarged text.
// ============================================================
import { HOME_SHEET_MIN_MAP_H, homeAutoNavLayout } from '../homeSheet';

describe('the auto-navigation countdown in the footer (m2 B5)', () => {
  const normal = { summaryH: 96, actionH: 48, fullH: 96, compactH: 52 };
  const large = { summaryH: 125, actionH: 62, fullH: 125, compactH: 68 };
  // Window heights with a 64 pt tab bar and a 24 pt status bar (topInset = 24 + 60).
  const at = (windowH: number) => ({ containerH: windowH - 64, topInset: 84 });

  it('320×480: neither fits with the summary above the map reserve, so it is suspended', () => {
    expect(homeAutoNavLayout({ ...at(480), ...normal })).toBe('suspended');
    expect(homeAutoNavLayout({ ...at(480), ...large })).toBe('suspended');
  });

  it('a medium screen gets the compact row; a tall one the full banner', () => {
    expect(homeAutoNavLayout({ ...at(560), ...normal })).toBe('compact');
    expect(homeAutoNavLayout({ ...at(640), ...normal })).toBe('full');
    expect(homeAutoNavLayout({ ...at(800), ...normal })).toBe('full');
    expect(homeAutoNavLayout({ ...at(640), ...large })).toBe('compact');
  });

  it('whatever it picks, the summary, the action and the countdown fit above the map reserve', () => {
    for (const windowH of [480, 520, 560, 600, 640, 720, 800]) {
      for (const h of [normal, large]) {
        const { containerH, topInset } = at(windowH);
        const layout = homeAutoNavLayout({ containerH, topInset, ...h });
        if (layout === 'suspended') continue;
        const countdown = layout === 'full' ? h.fullH : h.compactH;
        const used = HOME_SHEET_HANDLE_H + 4 + h.summaryH + h.actionH + 16 + countdown;
        expect(containerH - topInset - used, `${windowH} ${layout}`).toBeGreaterThanOrEqual(HOME_SHEET_MIN_MAP_H);
      }
    }
  });

  it('unmeasured heights use estimates (a 480 pt screen still suspends)', () => {
    expect(homeAutoNavLayout({ ...at(480), summaryH: 0, actionH: 0, fullH: 0, compactH: 0 })).toBe('suspended');
    expect(homeAutoNavLayout({ ...at(800), summaryH: 0, actionH: 0, fullH: 0, compactH: 0 })).toBe('full');
  });
});

// ============================================================
// TG-110 m3 B4: the countdown's form counts every spacing (the content's two paddings and its own
// outer margin), and the sheet's lowest height always holds the summary and the action.
// ============================================================
import {
  HOME_ACTION,
  HOME_SHEET_CONTENT_TOP,
  homeActionsStacked,
  homeFooterHeight,
  homeSheetMustShow,
  homeSummaryHeight,
  homeSummaryVariant,
  homeTodayUnread,
} from '../homeSheet';

describe('m3 B4: the auto-navigation countdown counts every spacing', () => {
  const unmeasured = { topInset: 84, summaryH: 0, actionH: 0, fullH: 0, compactH: 0 };
  // Online, full summary: 32 (handle + paddings) + 88 + 48 + 16 = 184 above the countdown.
  it.each([
    [534, 'full'],       // 184 + 96 + 10 = 290 = 534 − 84 − 160
    [533, 'compact'],
    [488, 'compact'],    // 184 + 52 + 8 = 244 = 488 − 84 − 160
    [487, 'suspended'],
  ] as const)('%i pt above the tab bar: %s', (containerH, form) => {
    expect(homeAutoNavLayout({ containerH, ...unmeasured })).toBe(form);
  });
});

describe('m3 B4: the lowest snap holds the summary and the action', () => {
  const small = { containerH: 416, topInset: 84 };
  const cap = small.containerH - small.topInset - HOME_SHEET_MIN_MAP_H;
  it.each([
    [false, false],
    [true, false],
    [true, true],
  ] as const)('online %s, on a break %s: compact at 480, inside the map reserve', (isOnline, isOnBreak) => {
    for (const withLastRide of [false, true]) {
      const variant = homeSummaryVariant({ ...small, isOnline, isOnBreak, reachable: true, withLastRide });
      expect(variant).toBe('compact');
      const mustShowH = homeSheetMustShow({
        summaryH: homeSummaryHeight(variant, withLastRide),
        footerH: homeFooterHeight({ isOnline, isOnBreak, reachable: true, compact: true }),
      });
      const [lowest] = homeSheetSnapPoints({ ...small, peekH: 0, footerH: 0, mustShowH });
      expect(lowest).toBeGreaterThanOrEqual(mustShowH);
      // Online the map's buttons are there: the sheet stays out of the reserve. Off shift the
      // reserve may give way (no buttons) rather than cut the figures.
      if (isOnline) expect(lowest).toBeLessThanOrEqual(cap);
    }
  });

  it('where even the compact form does not fit, the map gives way, never the figures', () => {
    const mustShowH = homeSheetMustShow({ summaryH: 140, footerH: 104 });
    const [lowest] = homeSheetSnapPoints({ containerH: 416, topInset: 84, peekH: 0, footerH: 0, mustShowH });
    expect(lowest).toBe(mustShowH);
    expect(mustShowH).toBe(HOME_SHEET_CONTENT_TOP + 140 + 104);
  });

  it('the comparison with yesterday is one more line of the full form, and the compact one leaves it out', () => {
    expect(homeSummaryHeight('full', false, true) - homeSummaryHeight('full', false)).toBe(18);
    expect(homeSummaryHeight('compact', false, true)).toBe(homeSummaryHeight('compact', false));
    // Online the full form takes 184 pt without it: 202 with it.
    const phone = { topInset: 84, isOnline: true, isOnBreak: false, reachable: true, withLastRide: false };
    const at = (containerH: number, withComparison: boolean) => homeSummaryVariant({ ...phone, containerH, withComparison });
    expect(at(84 + HOME_SHEET_MIN_MAP_H + 184, false)).toBe('full');
    expect(at(84 + HOME_SHEET_MIN_MAP_H + 201, true)).toBe('compact');
    expect(at(84 + HOME_SHEET_MIN_MAP_H + 202, true)).toBe('full');
  });

  it('a day that could not be read takes two lines, in place of the trips when there are none to say', () => {
    const line = { full: 18, compact: 14 } as const;
    for (const variant of ['full', 'compact'] as const) {
      expect(homeSummaryHeight(variant, false, false, 'day') - homeSummaryHeight(variant, false)).toBe(line[variant]);
    }
    // Only the amount is missing: the trips keep their line in the full form.
    expect(homeSummaryHeight('full', false, false, 'amount') - homeSummaryHeight('full', false)).toBe(2 * line.full);
    expect(homeSummaryHeight('compact', false, false, 'amount')).toBe(homeSummaryHeight('compact', false, false, 'day'));
    expect(homeTodayUnread(null)).toBeNull();
    expect(homeTodayUnread({ amount: 0, trips: 0 })).toBeNull();
    expect(homeTodayUnread({ amount: null, trips: null })).toBe('day');
    expect(homeTodayUnread({ amount: null, trips: 3 })).toBe('amount');
  });

  it('a big phone keeps the full summary', () => {
    expect(homeSummaryVariant({ containerH: 736, topInset: 84, isOnline: true, isOnBreak: true, reachable: true, withLastRide: true })).toBe('full');
  });
});

// TG-110 round 3, B1: gorhom keeps the driver's place as an index, so a height never goes away.
describe('two heights always, and never the same', () => {
  it('on any window and with any content, under the header, with the action and the map reserve kept', () => {
    for (const topInset of [60, 84, 119]) for (const containerH of [0, 40, 84, 120, 200, 296, 296.5, 336, 416, 576, 736, 900, 1300]) {
      for (const peekH of [0, 90, 150, 430, 2000]) for (const footerH of [0, 64, 104, 180]) for (const mustShowH of [0, 158, 170, 260]) {
        const points = homeSheetSnapPoints({ containerH, topInset, peekH, footerH, mustShowH });
        const what = JSON.stringify({ containerH, topInset, peekH, footerH, mustShowH, points });
        expect(points, what).toHaveLength(2);
        expect(points[0], what).toBeGreaterThan(0);
        expect(points[1] - points[0], what).toBeGreaterThanOrEqual(0.5);
        const room = containerH - topInset;
        if (room < 2) continue;
        expect(points[1], what).toBeLessThanOrEqual(room);
        // What is never cut: all of it, or all the room but the pixel the other height needs.
        const keep = Math.max(footerH > 0 ? HOME_SHEET_HANDLE_H + footerH : 0, mustShowH);
        expect(points[0], what).toBeGreaterThanOrEqual(Math.min(keep, room - 1));
        // The map gives way only to that, and to the same pixel.
        expect(points[1], what).toBeLessThanOrEqual(Math.max(room - HOME_SHEET_MIN_MAP_H, keep + 1, 2));
      }
    }
  });
});

// TG-100: with large text "Pausar" and "Desconectar" go one under the other. The sheet opened with
// the height of one row and changed while it opened, and 4 of 5 times it stayed below the screen.
describe('the two pinned actions with large text', () => {
  const online = { isOnline: true, isOnBreak: false, reachable: true, compact: true } as const;
  it.each([
    [360, 1, false], [320, 1.15, false],
    [360, 1.3, false], [360, 1.6, true],
    [320, 1.2, false], [320, 1.3, true], [320, 2, true],
    [430, 1.8, false], [430, 2, true],
  ])('%i wide, text %f: stacked %s', (windowW, fontScale, stacked) => {
    expect(homeActionsStacked({ windowW, fontScale })).toBe(stacked);
    const row = homeFooterHeight(online);
    const button = Math.max(48, Math.ceil(HOME_ACTION.line * fontScale) + 12);
    expect(homeFooterHeight({ ...online, text: { windowW, fontScale } })).toBe(stacked ? row - 48 + 2 * button + 10 : row);
  });

  it('on a break "Reanudar trabajo" does not share its row with any large text', () => {
    expect(homeActionsStacked({ windowW: 430, fontScale: 1.2 }, true)).toBe(true);
    expect(homeFooterHeight({ ...online, isOnBreak: true, text: { windowW: 430, fontScale: 1.2 } })).toBe(16 + 48 + 10 + 48);
  });

  it('the lowest height does not change when the footer is measured', () => {
    const text = { windowW: 320, fontScale: 2 };
    const phone = { containerH: 576, topInset: 84 };
    const estimated = homeFooterHeight({ ...online, text });
    const at = (footerH: number) => homeSheetSnapPoints({ ...phone, peekH: 420, footerH, mustShowH: homeSheetMustShow({ summaryH: 170, footerH }) });
    expect(at(estimated)).toEqual(at(16 + 48 + 10 + 48));
  });
});
