import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Platform, type ScrollView, type View } from 'react-native';
import { withFocusedField } from '@tricigo/ui/useRevealFocusedField';

/** The ScrollView ref is its host view, and its type leaves out that and its content's view. */
type ListRef = ScrollView & Pick<View, 'measure'> & { getInnerViewRef?: () => View | null };

/**
 * Scrolls `scrollView` until `section`, anywhere inside it, is in view, with `roomBelow`
 * points under it. A section already in view does not move the list, and one taller than
 * the list keeps its start in view. `mayScrollTo` is told where the list is about to go,
 * and can say no.
 */
export function revealSection(
  scrollView: ScrollView | null,
  section: View | null,
  roomBelow: number,
  mayScrollTo: (y: number) => boolean = () => true,
): void {
  const list = scrollView as ListRef | null;
  const content = list?.getInnerViewRef?.() ?? null;
  if (!list || !content || !section) return;
  section.measure((_x, _y, _width, height, _pageX, top) => {
    content.measure((_cx, _cy, _cw, _ch, _cpx, contentTop) => {
      list.measure((_lx, _ly, _lw, listHeight, _lpx, listTop) => {
        const covered = top + height + roomBelow - (listTop + listHeight);
        const move = Math.min(covered, top - listTop);
        const y = listTop - contentTop + move;
        if (move > 0 && mayScrollTo(y)) list.scrollTo({ y, animated: true });
      });
    });
  });
}

/**
 * How long after a section came into view its list can still get its final height (ms).
 * Measured on an iPhone 17: between 0.7 and 2.6 s, later on a busy machine.
 */
const LIST_SETTLES_MS = 10_000;

/** A section that was brought into view: when, and where the list went for it (null if it stayed). */
interface Reveal {
  sectionRef: RefObject<View | null>;
  roomBelow: number;
  at: number;
  y: number | null;
}

/**
 * The list several sections open in, and the last one of them that was brought into view.
 * Without `lastRef`, a list that something else of the screen also moves.
 */
interface RevealList {
  listRef: RefObject<ScrollView | null>;
  lastRef?: RefObject<Reveal | null>;
}

/**
 * A section that opens at the end of a list is below what the list shows: brings
 * it into view when it opens (TG-84). Only then, so it never moves a list the
 * rider has scrolled since. `listRef` goes on the ScrollView and `sectionRef` on
 * the View that appears, with `collapsable={false}`.
 *
 * `open` is whether the section is open or, where one can follow another, which
 * one is: a value that is another for each, like an id. A second section of the same
 * list takes what the first one returned as `list`.
 *
 * A screen is first drawn without its safe margins, so a section that opens with the
 * screen is measured in a list taller than it will be, and stayed 96 points short on an
 * iPhone (TG-34). With `listProps` on the ScrollView, the section comes into view again
 * when the list changes right after, unless the rider has moved the list. `onMovedAgain`
 * says when that moved it: its buttons left the place a finger was going to.
 */
export function useRevealOnOpen(
  open: boolean | number | string | null | undefined,
  roomBelow: number,
  { list, onMovedAgain }: { list?: RevealList; onMovedAgain?: () => void } = {},
) {
  const ownListRef = useRef<ScrollView>(null);
  const ownLastRef = useRef<Reveal | null>(null);
  const listRef = list?.listRef ?? ownListRef;
  const lastRef = list?.lastRef ?? ownLastRef;
  const sectionRef = useRef<View>(null);
  useEffect(() => {
    if (!open) return;
    const reveal: Reveal = { sectionRef, roomBelow, at: performance.now(), y: null };
    lastRef.current = reveal;
    revealSection(listRef.current, sectionRef.current, roomBelow, (y) => {
      reveal.y = y;
      return true;
    });
  }, [open, roomBelow, listRef, lastRef]);
  const listProps = {
    onLayout: () => {
      const last = lastRef.current;
      if (!last || performance.now() - last.at > LIST_SETTLES_MS) return;
      revealSection(listRef.current, last.sectionRef.current, last.roomBelow, (y) => {
        // Measured before the rider moved the list, or before another section opened.
        if (lastRef.current !== last) return false;
        // Already on its way there: the list has only told the height that was measured.
        if (last.y !== null && Math.abs(y - last.y) < 1) return false;
        last.y = y;
        onMovedAgain?.();
        return true;
      });
    },
    onScrollBeginDrag: () => { lastRef.current = null; },
  };
  return { listRef, sectionRef, lastRef, listProps };
}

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
