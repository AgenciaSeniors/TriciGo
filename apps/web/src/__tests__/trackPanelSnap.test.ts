import { describe, expect, it } from 'vitest';
import { draggedPanelPct, nearestPanelSnap, nextPanelSnap, PANEL_SNAP_PCT } from '@/lib/trackPanelSnap';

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
