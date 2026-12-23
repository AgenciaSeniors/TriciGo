import { useRef, type ReactNode } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

interface Props {
  /** Whether the content is there. While it is not, the box keeps the size it had. */
  filled: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  children?: ReactNode;
}

/**
 * A box whose content goes away and comes back, like a price that is asked again.
 * Meanwhile it stays as wide and as tall as it was, so what is next to it does not
 * move under the rider's finger (TG-90).
 */
export function KeptRoom({ filled, style, testID, children }: Props) {
  const room = useRef<{ minWidth: number; minHeight: number } | null>(null);
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (filled) room.current = { minWidth: width, minHeight: height };
  };
  return (
    <View testID={testID} style={[style, filled ? null : room.current]} onLayout={onLayout}>
      {children}
    </View>
  );
}
