// ============================================================
// The camera of a ride (TG-8).
//
// It shows what matters now (the driver and the pickup, then the rest of the
// trip) in the part of the map nothing covers, and shows it again when the
// sheet is dragged, the screen turns or the driver gets much nearer. Once the
// rider moves the map it stays where they leave it, and a button gives the
// camera back.
// ============================================================

import { useCallback, useEffect, useRef } from 'react';
import type mapboxgl from 'mapbox-gl';
import type { GeoPoint } from '@tricigo/utils';
import { ALL_COVERS, boundsOf, coveredInsets, framePadding, MIN_VIEW_PX, PAGE_COVERS, standsOnTop, type Insets } from './camera';
import { fitCorners } from './corners';
import { RecenterControl } from './recenterControl';

const MOVE_MS = 700;
/** The sheet and the window change size many times on their way to one place. */
const SETTLE_MS = 180;
/** Of zoom: with less than this to gain, the camera stays still. */
const CLOSER = 0.75;
/** A point this near to the edge of what shows is as good as out of it. */
const EDGE_PX = 12;

export interface RideView {
  /** Another one is another scene: the camera goes there at once. */
  key: string;
  points: readonly GeoPoint[];
  /** The drop pin, when it is one of them: it stands on its point and needs room above. */
  dropoff?: GeoPoint;
  maxZoom: number;
}

/**
 * Measures what covers the map and leaves it where the CSS reads it:
 * --map-covered-top and --map-covered-bottom, for the buttons of the map;
 * --map-sheet, for the bars the page draws over the sheet; and
 * --map-page-header, for the height of the map next to the panel on a desktop.
 */
function useCovered(frameRef: React.RefObject<HTMLElement | null>, onChange: () => void): React.RefObject<Insets> {
  const covered = useRef<Insets>({ top: 0, bottom: 0 });
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    const box = frameRef.current;
    if (!box) return;
    // Only the map of a ride page fills the screen. The others are a box in the
    // page, and the header passes over them while the rider scrolls.
    const hero = box.closest<HTMLElement>('.track-map-hero');
    let size = '';
    let settle: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      if (hero) {
        const header = document.querySelector<HTMLElement>('.header-glass');
        if (header) hero.parentElement?.style.setProperty('--map-page-header', `${header.offsetHeight}px`);
        const page = coveredInsets(box, PAGE_COVERS);
        hero.style.setProperty('--map-sheet', `${page.bottom}px`);
        // With the sheet all the way up there is no room for the bars.
        hero.classList.toggle('track-map-hero--covered', box.clientHeight - page.top - page.bottom < MIN_VIEW_PX);
        covered.current = coveredInsets(box);
      }
      const { top, bottom } = covered.current;
      box.style.setProperty('--map-covered-top', `${top}px`);
      box.style.setProperty('--map-covered-bottom', `${bottom}px`);
      const canvas = box.querySelector<HTMLElement>('.map-canvas');
      if (canvas) fitCorners(canvas);
      const next = [box.clientWidth, box.clientHeight, top, bottom].join();
      const changed = next !== size;
      size = next;
      return changed;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;

    const onResize = () => {
      if (!measure()) return;
      clearTimeout(settle);
      settle = setTimeout(() => latest.current(), SETTLE_MS);
    };
    const sizes = new ResizeObserver(onResize);
    const watch = () => {
      sizes.observe(box);
      if (hero) for (const el of document.querySelectorAll(ALL_COVERS)) sizes.observe(el);
    };
    watch();
    // What the page writes over the map comes and goes with the state of the ride: the SOS too, from
    // inside the panel.
    const bars = hero && new MutationObserver(() => {
      watch();
      onResize();
    });
    if (hero && bars) bars.observe(hero.parentElement ?? hero, { childList: true, subtree: true });
    return () => {
      clearTimeout(settle);
      sizes.disconnect();
      bars?.disconnect();
    };
  }, [frameRef]);

  return covered;
}

export function useRideCamera(
  map: mapboxgl.Map | null,
  frameRef: React.RefObject<HTMLElement | null>,
  view: RideView | null,
  recenterLabel: string,
): void {
  const latest = useRef(view);
  latest.current = view;
  const byHand = useRef(false);
  const scene = useRef<string | null>(null);
  const control = useRef<RecenterControl | null>(null);

  const show = useRef<(animate: boolean) => void>(() => undefined);
  const covered = useCovered(frameRef, () => {
    if (!byHand.current) show.current(true);
  });
  const target = useCallback(() => {
    const box = frameRef.current;
    const shown = latest.current;
    const bounds = shown && boundsOf(shown.points);
    if (!box || !bounds) return null;
    const size = { width: box.clientWidth, height: box.clientHeight };
    const padding = framePadding(size, covered.current, standsOnTop(shown.dropoff, shown.points));
    return padding && { bounds, padding, maxZoom: shown.maxZoom };
  }, [frameRef, covered]);
  show.current = (animate) => {
    const to = target();
    if (!map || !to) return;
    map.fitBounds(to.bounds, { padding: to.padding, maxZoom: to.maxZoom, duration: animate ? MOVE_MS : 0 });
  };

  useEffect(() => {
    if (!map) return;
    const recenter = new RecenterControl(() => {
      byHand.current = false;
      recenter.show(false);
      show.current(true);
    });
    control.current = recenter;
    map.addControl(recenter, 'top-right');
    // A gesture, a key and the zoom buttons bring their event; our own moves do not.
    const onMoveStart = (e: { originalEvent?: unknown }) => {
      if (!e.originalEvent) return;
      byHand.current = true;
      recenter.show(true);
    };
    map.on('movestart', onMoveStart);
    return () => {
      map.off('movestart', onMoveStart);
      control.current = null;
      scene.current = null;
      byHand.current = false;
    };
  }, [map]);

  useEffect(() => control.current?.setLabel(recenterLabel), [map, recenterLabel]);

  useEffect(() => {
    if (!map || !view) return;
    if (scene.current !== view.key) {
      const first = scene.current === null;
      scene.current = view.key;
      if (!byHand.current) show.current(!first);
      return;
    }
    const check = () => {
      const box = frameRef.current;
      if (!box || byHand.current) return;
      const { top, bottom } = covered.current;
      const out = view.points.some((p) => {
        const { x, y } = map.project([p.longitude, p.latitude]);
        return x < EDGE_PX || x > box.clientWidth - EDGE_PX || y < top + EDGE_PX || y > box.clientHeight - bottom - EDGE_PX;
      });
      const to = target();
      const zoom = to && map.cameraForBounds(to.bounds, { padding: to.padding, maxZoom: to.maxZoom })?.zoom;
      if (out || (zoom != null && Math.abs(zoom - map.getZoom()) >= CLOSER)) show.current(true);
    };
    if (!map.isMoving()) {
      check();
      return;
    }
    // Where it is going may already show it.
    map.once('moveend', check);
    return () => { map.off('moveend', check); };
  }, [map, view, frameRef, covered, target]);
}
