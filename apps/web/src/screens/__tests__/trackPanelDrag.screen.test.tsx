// TG8-05: dragging the ride panel up stops where track.css stops it, under the site's
// header and the 44 px strip of the Mapbox logo and the "i", not at 90 % of the screen.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { SITE_TOP_VAR } from '@/components/SiteTop';
import { TrackPanel } from '@/app/track/TrackPanel';
import { panelMaxPct } from '@/lib/trackPanelSnap';

afterEach(() => {
  document.documentElement.style.removeProperty(SITE_TOP_VAR);
  vi.unstubAllGlobals();
});

function pointer(el: Element, type: string, clientY: number) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY }));
}

describe('the ride panel drag', () => {
  // TG8-05 round 2: 500/104, 568/120 and 390/68 cap the top stop below 90 %; the drag lands on it.
  it.each([[740, 68], [844, 104], [500, 104], [568, 120], [390, 68], [300, 104]])('stops under the header on a %d px screen with a %d px header', async (screen, header) => {
    vi.stubGlobal('innerHeight', screen);
    document.documentElement.style.setProperty(SITE_TOP_VAR, `${header}px`);
    await renderScreen(() => <TrackPanel><p>ride</p></TrackPanel>);
    const handle = document.querySelector('.track-panel-handle')!;
    const panel = document.querySelector('.track-panel') as HTMLElement;
    await act(async () => {
      pointer(handle, 'pointerdown', 600);
      pointer(handle, 'pointermove', -4000);
    });
    expect(Number(panel.style.getPropertyValue('--track-panel-pct'))).toBeCloseTo(panelMaxPct(screen, header), 5);
    await act(async () => { pointer(handle, 'pointerup', -4000); });
    expect(panel.getAttribute('data-snap')).toBe('full');
    // The tap reaches the same stop: half, then the top, then back.
    await act(async () => { (handle as HTMLElement).click(); });
    const afterTap = panel.getAttribute('data-snap');
    await act(async () => { (handle as HTMLElement).click(); });
    expect([afterTap, panel.getAttribute('data-snap')]).toContain('full');
    // The top stop never goes above the strip under the header.
    expect(screen * Math.min(90, Number(panel.style.getPropertyValue('--track-panel-pct'))) / 100).toBeLessThanOrEqual(screen - header - 44 + 1e-6);
  });
});
