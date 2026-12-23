// ============================================================
// TG8-C4-05 and TG8-C4-07 (cross-review tg8-map-attribution-c4): on a low phone window
// the ornaments' strip took the panel's last pixels. At 180 px with a 104 px header the
// CSS left 32 px, exactly the handle, and the JS worked out a 24 % stop that the CSS
// never drew. And where half was capped onto full, the handle said "expand" when the
// next tap collapsed.
//
// One rule now, in trackPanelSnap.ts and track.css with the same numbers: the panel is
// never lower than its handle plus one usable row (32 + 44 px); the strip under the
// header gives way when it cannot fit with that. The handle's state is the stop the
// panel really rests at.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { SITE_TOP_VAR } from '@/components/SiteTop';
import { TrackPanel } from '@/app/track/TrackPanel';
import { PANEL_HANDLE_PX, PANEL_ROW_PX, panelMaxPct, panelMinPct, panelStops } from '@/lib/trackPanelSnap';
import { MAP_ORNAMENT_STRIP_PX } from '@/lib/trackPanelSnap';

const css = readFileSync(join(__dirname, '../../app/track/[id]/track.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const media = /@media\s*\(max-width:\s*768px\)\s*\{([\s\S]*)$/.exec(css)?.[1] ?? '';

/** The height track.css gives the panel, read from its rule with these inputs. */
function cssPanelPx(pct: number, screen: number, header: number): number {
  const rule = /\.track-panel\s*\{[^}]*?height:\s*max\(\s*(\d+)px\s*,\s*min\(\s*calc\(var\(--track-panel-pct,\s*55\)\s*\*\s*1vh\),\s*calc\(100vh\s*-\s*var\(--site-top-h,\s*64px\)\s*-\s*(\d+)px\)\s*\)\s*\)/.exec(media);
  expect(rule, 'track.css .track-panel height rule').not.toBeNull();
  const floor = Number(rule![1]);
  const strip = Number(rule![2]);
  return Math.max(floor, Math.min((pct * screen) / 100, screen - header - strip));
}

afterEach(() => {
  document.documentElement.style.removeProperty(SITE_TOP_VAR);
  vi.unstubAllGlobals();
});

describe('the phone panel keeps its content before the strip', () => {
  it('track.css uses the same numbers as trackPanelSnap.ts', () => {
    const handle = /\.track-panel-handle\s*\{([^}]*)\}/.exec(media)?.[1] ?? '';
    expect(handle).toMatch(new RegExp(`height:\\s*${PANEL_HANDLE_PX}px`));
    expect(cssPanelPx(0, 1000, 0)).toBe(PANEL_HANDLE_PX + PANEL_ROW_PX);
    expect(media).toMatch(new RegExp(`height:\\s*max\\(\\s*${PANEL_HANDLE_PX + PANEL_ROW_PX}px,\\s*min\\(\\s*calc\\(var\\(--track-panel-pct,\\s*55\\)\\s*\\*\\s*1dvh\\)`));
  });

  it.each([[180, 104], [200, 104], [240, 104], [300, 104], [568, 120], [844, 68]])(
    '%d px with a %d px header: every stop is drawn at its height and leaves a usable row',
    (screen, header) => {
      const min = panelMinPct(screen);
      const max = panelMaxPct(screen, header);
      for (const s of panelStops(max, min)) {
        const drawn = cssPanelPx(s.pct, screen, header);
        expect(drawn).toBeCloseTo((s.pct * screen) / 100, 5);
        expect(drawn - PANEL_HANDLE_PX).toBeGreaterThanOrEqual(PANEL_ROW_PX);
      }
      // The strip stays whenever the content fits with it.
      const room = screen - header - MAP_ORNAMENT_STRIP_PX;
      if (room >= PANEL_HANDLE_PX + PANEL_ROW_PX) expect((max * screen) / 100).toBeCloseTo(room, 5);
    },
  );

  it.each([[180, 104], [200, 104], [240, 104]])('%d/%d: the long content is reachable by keyboard from the handle', async (screen, header) => {
    vi.stubGlobal('innerHeight', screen);
    document.documentElement.style.setProperty(SITE_TOP_VAR, `${header}px`);
    await renderScreen(() => (
      <TrackPanel>{Array.from({ length: 30 }, (_, i) => <button key={i} type="button">action {i}</button>)}</TrackPanel>
    ));
    const panel = document.querySelector('.track-panel') as HTMLElement;
    const handle = document.querySelector('.track-panel-handle') as HTMLButtonElement;
    const body = document.querySelector('.track-panel-body') as HTMLElement;
    for (let i = 0; i < 4; i++) {
      const pct = Number(panel.style.getPropertyValue('--track-panel-pct'));
      expect(cssPanelPx(pct, screen, header) - PANEL_HANDLE_PX).toBeGreaterThanOrEqual(PANEL_ROW_PX);
      // The actions are inside the scrolling body, in the tab order after the handle.
      expect(body.querySelectorAll('button')).toHaveLength(30);
      await act(async () => { handle.click(); });
    }
  });
});

describe('the handle says what the next tap does (TG8-C4-07)', () => {
  it('300/104: half rests at the top, so it is expanded and collapses to peek', async () => {
    vi.stubGlobal('innerHeight', 300);
    document.documentElement.style.setProperty(SITE_TOP_VAR, '104px');
    await renderScreen(() => <TrackPanel><p>ride</p></TrackPanel>);
    const handle = document.querySelector('.track-panel-handle') as HTMLButtonElement;
    expect(handle.getAttribute('aria-expanded')).toBe('true');
    expect(handle.getAttribute('aria-label')).toBe(tr('track.panel_collapse', { ns: 'web' }));
    await act(async () => { handle.click(); });
    expect(document.querySelector('.track-panel')!.getAttribute('data-snap')).toBe('peek');
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    expect(handle.getAttribute('aria-label')).toBe(tr('track.panel_expand', { ns: 'web' }));
  });

  it('follows a resize and a change of the header', async () => {
    vi.stubGlobal('innerHeight', 844);
    document.documentElement.style.setProperty(SITE_TOP_VAR, '68px');
    await renderScreen(() => <TrackPanel><p>ride</p></TrackPanel>);
    const handle = document.querySelector('.track-panel-handle') as HTMLButtonElement;
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      vi.stubGlobal('innerHeight', 300);
      window.dispatchEvent(new Event('resize'));
    });
    expect(handle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      document.documentElement.style.setProperty(SITE_TOP_VAR, '104px');
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(handle.getAttribute('aria-expanded')).toBe('true');
    expect(handle.getAttribute('aria-label')).toBe(tr('track.panel_collapse', { ns: 'web' }));
  });
});
