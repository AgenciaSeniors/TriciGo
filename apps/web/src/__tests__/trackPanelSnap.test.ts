import { describe, expect, it } from 'vitest';
import { draggedPanelPct, nearestPanelSnap, nextPanelSnap, panelMaxPct, panelStops, PANEL_SNAP_PCT } from '@/lib/trackPanelSnap';

describe('the ride panel of a phone', () => {
  it('follows the finger, between its lowest and highest rest', () => {
    expect(draggedPanelPct(55, 80, 800)).toBe(65);
    expect(draggedPanelPct(55, -80, 800)).toBe(45);
    expect(draggedPanelPct(55, 5000, 800)).toBe(PANEL_SNAP_PCT.full);
    expect(draggedPanelPct(55, -5000, 800)).toBe(PANEL_SNAP_PCT.peek);
    expect(draggedPanelPct(55, 80, 0)).toBe(55);
  });

  it('rests at the nearest height', () => {
    expect(nearestPanelSnap(30)).toBe('peek');
    expect(nearestPanelSnap(60)).toBe('half');
    expect(nearestPanelSnap(80)).toBe('full');
  });

  it('a tap goes up, and from the top back to the middle', () => {
    expect(['peek', 'half', 'full'].map((s) => nextPanelSnap(s as 'peek'))).toEqual(['half', 'full', 'half']);
  });
});

// TG8-05: the panel never covers the map's top strip, where the Mapbox logo and the "i" sit
// under the site's header: the drag stops where the CSS stops it.
describe('the panel leaves the ornaments strip under the header', () => {
  it.each([[740, 68], [844, 68], [844, 104]])('on a %d px screen with a %d px header', (screen, header) => {
    const max = panelMaxPct(screen, header);
    expect(max).toBeLessThanOrEqual(PANEL_SNAP_PCT.full);
    expect(screen - (max / 100) * screen).toBeCloseTo(header + 44, 5);
    expect(draggedPanelPct(55, 5000, screen, max)).toBe(max);
  });

  it('keeps 90 % where the screen has room for it', () => {
    expect(panelMaxPct(2000, 64)).toBe(PANEL_SNAP_PCT.full);
    expect(panelMaxPct(0, 64)).toBe(PANEL_SNAP_PCT.full);
  });
});

describe('the stops the panel can really reach (TG8-05)', () => {
  it.each([[500, 104], [568, 120], [390, 68]])('on %d px with a %d px header the top of the drag is "full"', (screen, header) => {
    const max = panelMaxPct(screen, header);
    expect(nearestPanelSnap(max, max)).toBe('full');
    expect(nearestPanelSnap(PANEL_SNAP_PCT.half, max)).toBe('half');
    expect(panelStops(max).map((s) => s.snap)).toEqual(['peek', 'half', 'full']);
  });

  it('two stops at the same height: the top one ("full") wins and the list skips the other', () => {
    // 300 px, header 104: half (55 %) is capped to the same height as full.
    const max = panelMaxPct(300, 104);
    expect(max).toBeLessThan(PANEL_SNAP_PCT.half);
    expect(panelStops(max)).toEqual([{ snap: 'peek', pct: PANEL_SNAP_PCT.peek }, { snap: 'full', pct: max }]);
    expect(nearestPanelSnap(max, max)).toBe('full');
    expect(nearestPanelSnap(PANEL_SNAP_PCT.half, max)).toBe('full');
    // The keyboard and the tap follow the same list.
    expect(nextPanelSnap('peek', max)).toBe('full');
    expect(nextPanelSnap('full', max)).toBe('peek');
    // A half capped onto full counts as full: the tap goes back down.
    expect(nextPanelSnap('half', max)).toBe('peek');
  });
});
