// The site's header over the page, with the height a test gives it (lib/coveredEdges.ts).

import { coverEdge } from '@/lib/coveredEdges';

let gone: (() => void) | null = null;

/** Puts a header of `height` pixels at the top of the window; null takes it away. */
export function setHeader(height: number | null): void {
  const last = gone;
  gone = null;
  if (height !== null) {
    const el = document.createElement('header');
    el.getBoundingClientRect = () => new DOMRect(0, 0, 360, height);
    gone = coverEdge('top', el);
  }
  last?.();
}
