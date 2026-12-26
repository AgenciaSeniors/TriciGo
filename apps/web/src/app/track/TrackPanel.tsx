'use client';

// The information panel of /track/[id] and /track/share/[token]. On a desktop
// it is the column next to the map. On a phone it is a sheet over the map that
// the rider drags by its handle (TG-131): it used to be a box with its own
// scroll, at most 45 % of the screen, with "Cancelar viaje" at the bottom.

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import {
  PANEL_SNAP_PCT, draggedPanelPct, effectivePanelSnap, nearestPanelSnap, nextPanelSnap, panelMaxPct, panelMinPct, panelTapCollapses, type PanelSnap,
} from '@/lib/trackPanelSnap';
import { coveredHeight, onCoveredChange } from '@/lib/coveredEdges';

/** Under this many pixels, a press is a tap and not a drag. */
const TAP_SLOP_PX = 6;

/** The site's header in one row, until it is measured (globals.css). */
const HEADER_PX = 69;

interface PanelRange { min: number; max: number; headerPx: number }

function rangeUnder(headerPx: number): PanelRange {
  return { min: panelMinPct(window.innerHeight), max: panelMaxPct(window.innerHeight, headerPx), headerPx };
}

/**
 * How low and how high the panel may go now (TG-8): its content first, then the strip of map with
 * Mapbox's logo and credits under the header. The header grows with the text and with the notice
 * of a lost connection. Its open menu covers the map for a moment and goes: the panel stays still.
 */
function usePanelRange(): PanelRange | null {
  const [range, setRange] = useState<PanelRange | null>(null);
  useEffect(() => {
    const update = () => setRange((last) => {
      const menu = document.querySelector('.nav-mobile-menu') !== null;
      const next = rangeUnder(menu && last ? last.headerPx : coveredHeight('top') || HEADER_PX);
      return last && next.min === last.min && next.max === last.max && next.headerPx === last.headerPx ? last : next;
    });
    update();
    window.addEventListener('resize', update);
    const stop = onCoveredChange(update);
    return () => {
      window.removeEventListener('resize', update);
      stop();
    };
  }, []);
  return range;
}

export function TrackPanel({ children }: { children: ReactNode }) {
  const { t } = useTranslation('web');
  const [snap, setSnap] = useState<PanelSnap>('half');
  const [dragPct, setDragPct] = useState<number | null>(null);
  const range = usePanelRange();
  const min = range?.min ?? PANEL_SNAP_PCT.peek;
  const max = range?.max ?? PANEL_SNAP_PCT.full;
  // TG8-C4-07: the handle says what the next tap does, from the stop the panel rests at.
  const collapses = panelTapCollapses(snap, max, min);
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
    d.pct = draggedPanelPct(PANEL_SNAP_PCT[snap], up, window.innerHeight, max, min);
    setDragPct(d.pct);
  };
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    skipClick.current = true;
    // The stops it can really reach (capped), the same list the taps follow (TG8-05).
    setSnap(nearestPanelSnap(d.pct, max, min));
    setDragPct(null);
  };

  return (
    <div
      className={`track-panel${dragPct != null ? ' track-panel--dragging' : ''}`}
      data-snap={effectivePanelSnap(snap, max, min)}
      style={{
        '--track-panel-pct': dragPct ?? PANEL_SNAP_PCT[snap],
        ...(range ? { '--track-panel-top': `${range.headerPx}px` } : {}),
      } as CSSProperties}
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
          setSnap((s) => nextPanelSnap(s, max, min));
        }}
      >
        <span aria-hidden="true" />
      </button>
      <div className="track-panel-body">{children}</div>
    </div>
  );
}
