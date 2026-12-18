import { useEffect, useRef } from 'react';
import type { ScrollView, View } from 'react-native';

/**
 * Scrolls `list` until `section` is in view, with `roomBelow` points under it.
 * A section already in view does not move the list, and one taller than the list
 * keeps its start in view.
 *
 * `section` is a direct child of the ScrollView: `measure` gives where it starts
 * in its parent, which is then the list's content.
 */
export function revealSection(list: ScrollView | null, section: View | null, roomBelow: number): void {
  if (!list || !section) return;
  section.measure((_x, topInList, _width, height, _pageX, top) => {
    // The ScrollView ref is its host view, which its type leaves out.
    (list as unknown as View).measure((_lx, _ly, _lw, listHeight, _lpx, listTop) => {
      const covered = top + height + roomBelow - (listTop + listHeight);
      const move = Math.min(covered, top - listTop);
      const scrolled = listTop - (top - topInList);
      if (move > 0) list.scrollTo({ y: scrolled + move, animated: true });
    });
  });
}

/**
 * A section that opens at the end of a list is below what the list shows: brings
 * it into view when it opens (TG-84). Only then, so it never moves a list the
 * rider has scrolled since. `listRef` goes on the ScrollView and `sectionRef` on
 * the View that appears, with `collapsable={false}`.
 */
export function useRevealOnOpen(open: boolean, roomBelow: number) {
  const listRef = useRef<ScrollView>(null);
  const sectionRef = useRef<View>(null);
  useEffect(() => {
    if (open) revealSection(listRef.current, sectionRef.current, roomBelow);
  }, [open, roomBelow]);
  return { listRef, sectionRef };
}
