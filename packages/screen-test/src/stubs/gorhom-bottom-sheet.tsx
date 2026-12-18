// Screen tests — stand-in for @gorhom/bottom-sheet. The real one needs
// react-native-reanimated and react-native-gesture-handler, which only run on a
// device. Here a sheet is always open: it renders its children in a plain View,
// and its footer (footerComponent) after them.
import React, { forwardRef, useImperativeHandle, useState } from 'react';
import { ScrollView, View } from 'react-native';

// The real footer moves with a Reanimated shared value; nothing moves here.
export type BottomSheetFooterProps = { animatedFooterPosition: { value: number } };

// Only children, the footer, the top inset and the snap points matter here; the sheet's
// other props are only recorded. The top inset (where the sheet stops when pulled up), the snap
// points (JSON), the initial index, whether gorhom adds a snap point from the content's height
// (enableDynamicSizing, unset = gorhom's default, true) and a number for each mounted sheet show
// as data-top-inset, data-snap-points, data-index, data-dynamic-sizing and data-instance on the
// sheet, for a test to read.
type Props = {
  children?: React.ReactNode;
  footerComponent?: React.ComponentType<BottomSheetFooterProps>;
  topInset?: number;
  snapPoints?: (number | string)[];
  index?: number;
  enableDynamicSizing?: boolean;
};

let instances = 0;

const FOOTER_POSITION = { value: 0 };

const noop = () => undefined;

const BottomSheet = forwardRef<unknown, Props>(function BottomSheet(
  { children, footerComponent: Footer, topInset, snapPoints, index, enableDynamicSizing },
  ref,
) {
  const [instance] = useState(() => ++instances);
  useImperativeHandle(ref, () => ({
    expand: noop,
    collapse: noop,
    close: noop,
    snapToIndex: noop,
    snapToPosition: noop,
    forceClose: noop,
  }));
  return (
    <View testID="bottom-sheet" {...({ dataSet: {
      topInset: String(topInset ?? 0), snapPoints: JSON.stringify(snapPoints ?? []), index: String(index ?? 0),
      dynamicSizing: String(enableDynamicSizing ?? true), instance: String(instance),
    } } as object)}>
      {children}
      {Footer ? <Footer animatedFooterPosition={FOOTER_POSITION} /> : null}
    </View>
  );
});

export default BottomSheet;
export const BottomSheetModal = BottomSheet;
export const BottomSheetModalProvider = ({ children }: Props) => <>{children}</>;
export const BottomSheetView = ({ children }: Props) => <View>{children}</View>;
export const BottomSheetScrollView = ({ children }: Props) => <ScrollView>{children}</ScrollView>;
export const BottomSheetFlatList = ScrollView;
export const BottomSheetBackdrop = () => null;
export const BottomSheetFooter = ({ children }: Partial<BottomSheetFooterProps> & { children?: React.ReactNode }) => (
  <View>{children}</View>
);
export const BottomSheetTextInput = View;
export type BottomSheetBackdropProps = Record<string, unknown>;
export const useBottomSheet = () => ({ expand: noop, collapse: noop, close: noop, snapToIndex: noop });
