import { useEffect, useRef, type RefObject } from 'react';
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** Points from the end that still count as being there: about one short message. */
const NEAR_END = 60;
/** After the animation of a scroll (250 ms on Android). */
const SETTLED_MS = 350;
/** A glide whose end is never told does not stop the chat from following the keyboard. */
const GLIDE_MS = 3000;
/** What a new message has to change the size of the list. Later than that, its row is not one that the list draws yet. */
const ROWS_MS = 100;

/**
 * Keeps the last message of a chat on screen: when one arrives, and when the keyboard
 * or the typing line takes part of the list. Spread what it returns on the FlatList.
 *
 * FlatList only tells of a new content size, and opening the keyboard does not change
 * it: the last messages stayed behind the input bar. Somebody who went up to read older
 * ones is not moved by the keyboard, only by a new message, as before.
 *
 * `lastId` names the last message, and stays the same while that message is saved
 * (`chatMessageKey`). The content also changes its size when the rows above are drawn:
 * in a long chat, going up drew them and took the person back to the end.
 */
export function useLastMessageInView(listRef: RefObject<FlatList<any> | null>, lastId: string | undefined) {
  const readingOlder = useRef(false);
  /** The last message that the list was taken to. */
  const shown = useRef<string | undefined>(undefined);
  /** The scroll in progress was started by a finger: it is on the list, or the list still glides after it. */
  const byHand = useRef(false);
  const finger = useRef(false);
  const gliding = useRef(false);
  /** The list changed its height while a finger moved it: it waits until the person lets go. */
  const waiting = useRef(false);

  const again = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const glide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => clearTimeout(again.current);
  useEffect(() => () => { clearTimeout(again.current); clearTimeout(glide.current); }, []);

  const scrollToEnd = (animated: boolean) => {
    // The scroll view goes to the real end. FlatList.scrollToEnd works it out from the rows it
    // has measured, and right after the messages load that is an estimate.
    const scroll = listRef.current?.getNativeScrollRef?.() as { scrollToEnd?: (options: { animated: boolean }) => void } | null | undefined;
    if (typeof scroll?.scrollToEnd === 'function') scroll.scrollToEnd({ animated });
    else listRef.current?.scrollToEnd({ animated });
  };
  /** The end once more in a moment, unless a finger is on the list or left it somewhere else. */
  const endSoon = () => {
    stop();
    again.current = setTimeout(() => { if (!finger.current && !gliding.current && !readingOlder.current) scrollToEnd(false); }, SETTLED_MS);
  };
  const toEnd = (animated: boolean) => {
    if (!finger.current) byHand.current = false;
    gliding.current = false;
    scrollToEnd(animated);
    // Android runs a scroll before it puts the new rows on screen (MountItemDispatcher), so its end is the
    // one of before: a chat that came back with the keyboard open stayed at the tenth of twelve messages,
    // the first ones a list draws. Once more when they are there; it does nothing if it is at the end.
    endSoon();
  };
  // Only a drag says where the person wants to be. Android says that a scroll of ours ended too, at the end there was
  // before the last rows: counted as somebody reading, the keyboard covered the last message the next time it opened.
  const settle = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!byHand.current) return;
    readingOlder.current = contentSize.height - layoutMeasurement.height - contentOffset.y > NEAR_END;
    // Its height changed meanwhile: after the time a glide needs to start, since letting go near the end can still go up.
    if (waiting.current) endSoon();
    waiting.current = false;
  };

  /** The list, or what is in it, changed its height, and nobody wrote: whoever was at the end stays there. */
  const follow = (animated: boolean) => {
    if (finger.current || gliding.current) waiting.current = true;
    else if (!readingOlder.current) toEnd(animated);
  };

  const newMessage = () => {
    shown.current = lastId;
    readingOlder.current = false;
    toEnd(true);
  };
  // Far above the end of a long chat, the list does not draw the new row and keeps its size: nothing happened until the
  // next drag, which drew some rows and threw the person to the end (iPhone, 150 messages). A list that has not shown its
  // first messages yet tells of its size when it does.
  useEffect(() => {
    const late = setTimeout(() => { if (shown.current !== undefined && lastId !== shown.current) newMessage(); }, ROWS_MS);
    return () => clearTimeout(late);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new last message; the rest are refs.
  }, [lastId]);

  return {
    onContentSizeChange: () => { if (lastId === shown.current) follow(true); else newMessage(); },
    onLayout: () => follow(false),
    // A finger on the list wins over the second scroll, and over a change of its height.
    onScrollBeginDrag: () => { finger.current = true; byHand.current = true; gliding.current = false; stop(); },
    onScrollEndDrag: (event: NativeSyntheticEvent<NativeScrollEvent>) => { finger.current = false; settle(event); },
    onMomentumScrollBegin: () => {
      gliding.current = byHand.current;
      clearTimeout(glide.current);
      glide.current = setTimeout(() => { gliding.current = false; }, GLIDE_MS);
    },
    onMomentumScrollEnd: (event: NativeSyntheticEvent<NativeScrollEvent>) => { gliding.current = false; settle(event); },
  };
}
