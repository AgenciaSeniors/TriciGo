'use client';

// The information panel of /track/[id] and /track/share/[token]. On a desktop
// it is the column next to the map. On a phone it is a sheet over the map that
// the rider drags by its handle (TG-131): it used to be a box with its own
// scroll, at most 45 % of the screen, with "Cancelar viaje" at the bottom.

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import {
  PANEL_SNAP_PCT, draggedPanelPct, nearestPanelSnap, nextPanelSnap, panelMaxPct, panelMinPct, panelTapCollapses, type PanelSnap,
} from '@/lib/trackPanelSnap';
import { SITE_TOP_VAR } from '@/components/SiteTop';

/** Under this many pixels, a press is a tap and not a drag. */
const TAP_SLOP_PX = 6;

/** The site header's height SiteTop published (TG-8), 64 until it does, as track.css reads it. */
function siteTopPx(): number {
  const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(SITE_TOP_VAR));
  return Number.isFinite(v) ? v : 64;
}

interface PanelRange { min: number; max: number }

/** How low and how high the panel may go now: its content first, then the logo's strip. */
function readRange(): PanelRange {
  return { min: panelMinPct(window.innerHeight), max: panelMaxPct(window.innerHeight, siteTopPx()) };
}

/** The range, followed through a resize and a change of the header's height (SiteTop). */
function usePanelRange(): PanelRange {
  const [range, setRange] = useState<PanelRange>({ min: PANEL_SNAP_PCT.peek, max: PANEL_SNAP_PCT.full });
  useEffect(() => {
    const update = () => setRange((r) => {
      const n = readRange();
      return n.min === r.min && n.max === r.max ? r : n;
    });
    update();
    window.addEventListener('resize', update);
    const watch = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
    watch?.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    return () => {
      window.removeEventListener('resize', update);
      watch?.disconnect();
    };
  }, []);
  return range;
}

export function TrackPanel({ children }: { children: ReactNode }) {
  const { t } = useTranslation('web');
  const [snap, setSnap] = useState<PanelSnap>('half');
  const [dragPct, setDragPct] = useState<number | null>(null);
  const range = usePanelRange();
  // TG8-C4-07: the handle says what the next tap does, from the stop the panel rests at.
  const collapses = panelTapCollapses(snap, range.max, range.min);
  const drag = useRef<{ startY: number; pct: number; moved: boolean } | null>(null);
  // The browser fires a click after a drag: that one must not move the panel again.
  const skipClick = useRef(false);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    skipClick.current = false;
    drag.current = { startY: e.clientY, pct: PANEL_SNAP_PCT[snap], moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const up = d.startY - e.clientY;
    if (!d.moved && Math.abs(up) < TAP_SLOP_PX) return;
    d.moved = true;
    // The drag stops where track.css stops the panel: under the header and the logo's strip.
    const r = readRange();
    d.pct = draggedPanelPct(PANEL_SNAP_PCT[snap], up, window.innerHeight, r.max, r.min);
    setDragPct(d.pct);
  };
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    skipClick.current = true;
    // The stops it can really reach (capped), the same list the taps follow (TG8-05).
    const r = readRange();
    setSnap(nearestPanelSnap(d.pct, r.max, r.min));
    setDragPct(null);
  };

  return (
    <div
      className={`track-panel${dragPct != null ? ' track-panel--dragging' : ''}`}
      data-snap={snap}
      style={{ '--track-panel-pct': dragPct ?? PANEL_SNAP_PCT[snap] } as CSSProperties}
    >
      <button
        type="button"
        className="track-panel-handle"
        aria-label={collapses ? t('track.panel_collapse') : t('track.panel_expand')}
        aria-expanded={collapses}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={() => {
          if (skipClick.current) {
            skipClick.current = false;
            return;
          }
          const r = readRange();
          setSnap((s) => nextPanelSnap(s, r.max, r.min));
        }}
      >
        <span aria-hidden="true" />
      </button>
      <div className="track-panel-body">{children}</div>
    </div>
  );
}
