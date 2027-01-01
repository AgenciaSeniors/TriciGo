import { useEffect, useRef, type RefObject } from 'react';
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** Points from the end that still count as being there: about one short message. */
const NEAR_END = 60;
/** After the animation of a scroll (250 ms on Android). */
const SETTLED_MS = 350;

/**
 * Keeps the last message of a chat on screen: when one arrives, and when the keyboard
 * or the typing line takes part of the list. Spread what it returns on the FlatList.
 *
 * FlatList only tells of a new content size, and opening the keyboard does not change
 * it: the last messages stayed behind the input bar. Somebody who went up to read older
 * ones is not moved by the keyboard, only by a new message, as before.
 */
export function useLastMessageInView(listRef: RefObject<FlatList<any> | null>) {
  const readingOlder = useRef(false);

  const again = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => clearTimeout(again.current);
  useEffect(() => stop, []);

  const scrollToEnd = (animated: boolean) => {
    // The scroll view goes to the real end. FlatList.scrollToEnd works it out from the rows it
    // has measured, and right after the messages load that is an estimate.
    const scroll = listRef.current?.getNativeScrollRef?.() as { scrollToEnd?: (options: { animated: boolean }) => void } | null | undefined;
    if (typeof scroll?.scrollToEnd === 'function') scroll.scrollToEnd({ animated });
    else listRef.current?.scrollToEnd({ animated });
  };
  const toEnd = (animated: boolean) => {
    scrollToEnd(animated);
    // Android runs a scroll before it puts the new rows on screen (MountItemDispatcher), so its end is the
    // one of before: a chat that came back with the keyboard open stayed at the tenth of twelve messages,
    // the first ones a list draws. Once more when they are there; it does nothing if it is at the end.
    stop();
    again.current = setTimeout(() => scrollToEnd(false), SETTLED_MS);
  };
  // Only a drag says where the person wants to be: a scroll of ours does not.
  const settle = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    readingOlder.current = contentSize.height - layoutMeasurement.height - contentOffset.y > NEAR_END;
  };

  return {
    onContentSizeChange: () => { readingOlder.current = false; toEnd(true); },
    onLayout: () => { if (!readingOlder.current) toEnd(false); },
    // A finger on the list wins over the second scroll.
    onScrollBeginDrag: stop,
    onScrollEndDrag: settle,
    onMomentumScrollEnd: settle,
  };
}
