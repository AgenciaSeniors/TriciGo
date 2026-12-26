import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { getMotionLevel } from '@tricigo/ui/motion';

interface SearchPanelListProps {
  /** Android: how much the keyboard covers, 0 while it is closed. Always 0 on iOS, where a short list slides too. */
  keyboard: number;
  paddingTop: number;
  backgroundColor: string;
  children: ReactNode;
}

/** Android moves in whole pixels: less than a point over the end is the end. */
const isBack = ({ y, end }: { y: number; end: number }) => y < end + 1;

/**
 * The list of the full-screen address search. «Buscar cerca» is behind the keyboard: sliding the
 * list closes it. Android slides only a list longer than its box, so it gets the height of the
 * keyboard at the end while it is open.
 *
 * That room does not go when the keyboard does. The keyboard closes under the finger, and Android
 * puts a list that got shorter at its new end in one frame: 156 points back to the top on the
 * emulator. It goes when the list is back where it can be without it: the finger took it there, or,
 * once the finger let go, the list goes back on its own.
 */
export function SearchPanelList({ keyboard, paddingTop, backgroundColor, children }: SearchPanelListProps) {
  const listRef = useRef<ScrollView>(null);
  /** Where the list is, and the last place it can be without the room. */
  const at = useRef({ y: 0, end: 0 });
  /** null: nobody moves it. A finger that lets go may leave it moving. */
  const finger = useRef<'on' | 'let go' | null>(null);
  const [kept, setKept] = useState(0);
  const room = keyboard || kept;

  const goBack = useCallback(() => {
    if (isBack(at.current)) setKept(0);
    else listRef.current?.scrollTo({ y: at.current.end, animated: getMotionLevel() !== 'basic' });
  }, []);

  useEffect(() => {
    if (keyboard > 0) setKept(keyboard);
    else if (finger.current === null) goBack();
  }, [keyboard, goBack]);

  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    at.current = { y: contentOffset.y, end: Math.max(0, contentSize.height - room - layoutMeasurement.height) };
    if (keyboard === 0 && kept > 0 && isBack(at.current)) setKept(0);
  };

  return (
    // The top room is the box's: Android leaves a padding of the ScrollView out of how far it slides.
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor, zIndex: 20, paddingTop }}>
      <ScrollView
        ref={listRef}
        contentContainerStyle={{ paddingHorizontal: 16, flexGrow: 1, paddingBottom: room }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={16}
        onScroll={onScroll}
        onScrollBeginDrag={() => { finger.current = 'on'; }}
        onScrollEndDrag={() => { finger.current = 'let go'; }}
        onMomentumScrollEnd={() => {
          // Android tells it after every drag, moving or not, and also when the way back ends or a finger stops it.
          if (finger.current !== 'let go') return;
          finger.current = null;
          if (keyboard === 0) goBack();
        }}
      >
        {children}
      </ScrollView>
    </View>
  );
}
