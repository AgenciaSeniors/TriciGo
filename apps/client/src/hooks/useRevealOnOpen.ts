import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Platform, type ScrollView, type View } from 'react-native';
import { withFocusedField } from '@tricigo/ui/useRevealFocusedField';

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
 *
 * `open` is whether the section is open or, where one can follow another, which
 * one is: a value that is another for each, like an id. A second section of the same
 * list takes the first one's `listRef` as `sharedListRef`.
 */
export function useRevealOnOpen(
  open: boolean | number | string | null | undefined,
  roomBelow: number,
  sharedListRef?: RefObject<ScrollView | null>,
) {
  const ownListRef = useRef<ScrollView>(null);
  const listRef = sharedListRef ?? ownListRef;
  const sectionRef = useRef<View>(null);
  useEffect(() => {
    if (open) revealSection(listRef.current, sectionRef.current, roomBelow);
  }, [open, roomBelow, listRef]);
  return { listRef, sectionRef };
}

/** The ScrollView ref is its host view, and its type leaves out that and its content's view. */
type ListRef = ScrollView & Pick<View, 'measure'> & { getInnerViewRef?: () => View | null };

/**
 * Android: while a sheet sits on the keyboard, its list shows the whole field
 * being typed in, with `roomBelow` points under it (TG-84).
 *
 * `raised` is how far the sheet rose, 0 while the keyboard is closed. A sheet
 * that gets shorter when it rises can leave the field below what its list shows.
 * The result goes on the list's `onFocus`: with the keyboard already open, going
 * to another field changes nothing else.
 */
export function useRevealTypedField(
  listRef: RefObject<ScrollView | null>,
  raised: number,
  roomBelow: number,
): () => void {
  const raisedRef = useRef(raised);
  raisedRef.current = raised;

  // Focus can return to the same input before its first measurement arrives.
  const latest = useRef(0);
  const reveal = useCallback(() => {
    const request = ++latest.current;
    if (Platform.OS !== 'android' || raisedRef.current === 0) return;
    const list = listRef.current as ListRef | null;
    const content = list?.getInnerViewRef?.() ?? null;
    if (!list || !content) return;
    const isUp = () => raisedRef.current > 0 && request === latest.current && list === listRef.current;
    withFocusedField({ event: {}, isUp }, content, (top, height, isCurrent) => {
      content.measure((_x, _y, _w, _h, _pageX, contentTop) => {
        list.measure((_lx, _ly, _lw, listHeight, _lpx, listTop) => {
          if (!isCurrent()) return;
          // Stay put between the two edges. For a field taller than the
          // usable list, keep its start visible.
          const currentY = listTop - contentTop;
          const bottomY = top + height + roomBelow - listHeight;
          const y = Math.min(top, Math.max(currentY, bottomY));
          if (y !== currentY) list.scrollTo({ y, animated: true });
        });
      });
    });
  }, [listRef, roomBelow]);

  useEffect(() => {
    reveal();
  }, [raised, reveal]);

  return reveal;
}
