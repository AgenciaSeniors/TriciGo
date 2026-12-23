'use client';

// The information panel of /track/[id] and /track/share/[token]. On a desktop
// it is the column next to the map. On a phone it is a sheet over the map that
// the rider drags by its handle (TG-131): it used to be a box with its own
// scroll, at most 45 % of the screen, with "Cancelar viaje" at the bottom.

import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { PANEL_SNAP_PCT, draggedPanelPct, nearestPanelSnap, nextPanelSnap, panelMaxPct, type PanelSnap } from '@/lib/trackPanelSnap';
import { SITE_TOP_VAR } from '@/components/SiteTop';

/** Under this many pixels, a press is a tap and not a drag. */
const TAP_SLOP_PX = 6;

/** The site header's height SiteTop published (TG-8), 64 until it does, as track.css reads it. */
function siteTopPx(): number {
  const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(SITE_TOP_VAR));
  return Number.isFinite(v) ? v : 64;
}

/** The highest the panel may go now: under the header and the logo's strip. */
function maxPct(): number {
  return panelMaxPct(window.innerHeight, siteTopPx());
}

export function TrackPanel({ children }: { children: ReactNode }) {
  const { t } = useTranslation('web');
  const [snap, setSnap] = useState<PanelSnap>('half');
  const [dragPct, setDragPct] = useState<number | null>(null);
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
    d.pct = draggedPanelPct(PANEL_SNAP_PCT[snap], up, window.innerHeight, maxPct());
    setDragPct(d.pct);
  };
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    skipClick.current = true;
    // The stops it can really reach (capped), the same list the taps follow (TG8-05).
    setSnap(nearestPanelSnap(d.pct, maxPct()));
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
        aria-label={snap === 'full' ? t('track.panel_collapse') : t('track.panel_expand')}
        aria-expanded={snap === 'full'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={() => {
          if (skipClick.current) {
            skipClick.current = false;
            return;
          }
          setSnap((s) => nextPanelSnap(s, maxPct()));
        }}
      >
        <span aria-hidden="true" />
      </button>
      <div className="track-panel-body">{children}</div>
    </div>
  );
}
