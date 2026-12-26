import type { ReactNode } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

/** The size that each box had, by its name. Of the screen: a box that is drawn again finds its own. */
export type KeptSizes = Record<string, { minWidth: number; minHeight: number }>;

interface Props {
  sizes: KeptSizes;
  name: string;
  /** Whether the content is there. While it is not, the box keeps the size it had. */
  filled: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/**
 * A box whose content goes away and comes back, like a price that is asked again.
 * Meanwhile it stays as wide and as tall as it was, so what is next to it does not
 * move under the rider's finger (TG-90).
 */
export function KeptRoom({ sizes, name, filled, style, children }: Props) {
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (filled) sizes[name] = { minWidth: width, minHeight: height };
  };
  return (
    <View testID={name} style={[style, filled ? null : sizes[name]]} onLayout={onLayout}>
      {children}
    </View>
  );
}
