'use client';

import { useLayoutEffect, useState, type RefObject } from 'react';
import { coverEdge, coveredHeight, onCoveredChange } from '@/lib/coveredEdges';

/** Between a floating notice and the edges of the window. */
export const NOTICE_GAP = 16;
/** Above and below a control: its focus outline and some air. --covered-gap in globals.css. */
const CONTROL_GAP = 8;

/** The window as it is with the phone's address bar showing: that bar comes and goes while the reader scrolls. */
const windowHeight = () => document.documentElement.clientHeight || window.innerHeight;

/**
 * Whether a notice at the bottom of the window can float over the page (TG-394). While it floats,
 * the page knows how much it covers (lib/coveredEdges.ts), so the focus always stops above it.
 *
 * It returns false when the notice has to be part of the page instead, at the end of it:
 * - while less than a third of the window would be left between the header and the notice. With
 *   enlarged text on a phone the notice is as tall as the window, and nobody could read the page;
 * - from the moment the keyboard reaches a control that does not fit in that room, until the
 *   notice is closed. Otherwise it would come and go on every Tab.
 */
export function useFloatingNotice(ref: RefObject<HTMLElement | null>, open: boolean): boolean {
  const [room, setRoom] = useState(true);
  const [inTheWay, setInTheWay] = useState(false);
  const floats = room && !inTheWay;

  useLayoutEffect(() => {
    const notice = ref.current;
    if (!open || !notice) return undefined;
    const place = () => {
      const free = windowHeight() - coveredHeight('top') - notice.getBoundingClientRect().height - NOTICE_GAP;
      const enough = free >= windowHeight() / 3;
      setRoom(enough);
      const control = document.activeElement;
      if (!enough || !control?.matches(':focus-visible')) return;
      if (notice.contains(control) || control.closest('.site-top')) return;
      if (control.getBoundingClientRect().height + 2 * CONTROL_GAP > free) setInTheWay(true);
    };
    place();
    const stopHeader = onCoveredChange(place);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(notice);
    window.addEventListener('resize', place);
    document.addEventListener('focusin', place);
    return () => {
      stopHeader();
      observer?.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('focusin', place);
      setInTheWay(false);
    };
  }, [open, ref]);

  useLayoutEffect(
    () => (open && floats && ref.current ? coverEdge('bottom', ref.current) : undefined),
    [open, floats, ref],
  );

  return floats;
}
