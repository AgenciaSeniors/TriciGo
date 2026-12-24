/**
 * What covers the top and the bottom edge of the window: the sticky header, with its offline
 * warning and its open menu, and the cookie notice.
 *
 * The browser brings a focused control, or an anchor's target, to the edge of the window, where
 * these two hide it (TG-394, TG-413, TG-424, TG-435, TG-448). No stylesheet knows their height:
 * the header has one row or three depending on the width and on the reader's text size. So it is
 * measured here, in one place, and written on <html> as --covered-top and --covered-bottom.
 * globals.css turns both into the scroll-padding of every page: a page needs no margin of its own
 * for the header.
 */

type Edge = 'top' | 'bottom';

const covers: Record<Edge, Set<HTMLElement>> = { top: new Set(), bottom: new Set() };
const heights: Record<Edge, number> = { top: 0, bottom: 0 };
const listeners = new Set<() => void>();

/** Pixels of that edge that are covered now. */
export function coveredHeight(edge: Edge): number {
  return heights[edge];
}

/** Calls back each time an edge is more or less covered. Returns how to stop. */
export function onCoveredChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Counts the element as covering that edge, for as long as it is there. Returns how to stop. */
export function coverEdge(edge: Edge, el: HTMLElement): () => void {
  covers[edge].add(el);
  const update = () => measure(edge);
  update();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
  observer?.observe(el);
  return () => {
    observer?.disconnect();
    covers[edge].delete(el);
    update();
  };
}

function measure(edge: Edge): void {
  const height = Math.max(0, ...Array.from(covers[edge], (el) => {
    // The gap between the box and the edge, for a notice that floats above it.
    const gap = parseFloat(getComputedStyle(el)[edge]) || 0;
    return Math.ceil(el.getBoundingClientRect().height + gap);
  }));
  if (height === heights[edge]) return;

  const anchor = edge === 'top' ? restingAnchor() : null;
  heights[edge] = height;
  const { style } = document.documentElement;
  if (height) style.setProperty(`--covered-${edge}`, `${height}px`);
  else style.removeProperty(`--covered-${edge}`);

  anchor?.scrollIntoView({ block: 'start', behavior: 'instant' });
  keepFocusInView();
  listeners.forEach((listener) => listener());
}

/**
 * The target of the address's anchor, while the page still rests on it. The browser scrolls to it
 * before the header is measured, so a header taller than expected would cover its title.
 */
function restingAnchor(): Element | null {
  let target: Element | null = null;
  try {
    target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
  } catch {
    return null; // Not a valid address: nothing was scrolled to.
  }
  if (!target) return null;
  const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  return Math.abs(target.getBoundingClientRect().top - padding) <= 2 ? target : null;
}

/** The control with the keyboard's focus, when it is in the page and not in what covers it. */
function focusInPage(): Element | null {
  const el = document.activeElement;
  if (!el?.matches(':focus-visible')) return null;
  return [...covers.top, ...covers.bottom].some((cover) => cover.contains(el)) ? null : el;
}

/**
 * Shows the start of a focused control taller than the room left, a blog card with enlarged text on
 * a phone: the browser centres it, with its first lines under the header. After the browser's own
 * scroll, which comes with the focus.
 */
export function showTallFocusFromStart(): void {
  requestAnimationFrame(() => {
    const el = focusInPage();
    const room = window.innerHeight - heights.top - heights.bottom;
    if (el && el.getBoundingClientRect().height > room) el.scrollIntoView({ block: 'start', behavior: 'instant' });
  });
}

/** Shows the control with the keyboard's focus whole again, unless the reader scrolled away from it. */
function keepFocusInView(): void {
  const el = focusInPage();
  if (!el) return;
  const { top, bottom } = el.getBoundingClientRect();
  if (bottom > 0 && top < window.innerHeight) el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}
