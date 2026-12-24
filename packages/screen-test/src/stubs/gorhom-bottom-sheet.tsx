// Screen tests — stand-in for @gorhom/bottom-sheet. The real one needs
// react-native-reanimated and react-native-gesture-handler, which only run on a
// device. Here a sheet is always open: it renders its children in a plain View,
// and its footer (footerComponent) after them.
import React, { forwardRef, useEffect, useImperativeHandle } from 'react';
import { ScrollView, View } from 'react-native';

// The real footer moves with a Reanimated shared value; nothing moves here.
export type BottomSheetFooterProps = { animatedFooterPosition: { value: number } };

// Only children, the footer, the top inset, the snap points and onChange matter here; the
// sheet's other props are ignored. Like the real one, it says onChange(index) once it opened
// (DraggableSheet asks a silent sheet to open, and mounts it again, TG-463). The top inset (where the sheet stops when pulled up)
// and the snap points show as data-top-inset and data-snap-points (JSON) on the sheet, for a
// test to read.
type Props = {
  children?: React.ReactNode;
  footerComponent?: React.ComponentType<BottomSheetFooterProps>;
  topInset?: number;
  snapPoints?: (number | string)[];
  index?: number;
  onChange?: (index: number, position: number, type: number) => void;
};

const FOOTER_POSITION = { value: 0 };

const noop = () => undefined;

const BottomSheet = forwardRef<unknown, Props>(function BottomSheet(
  { children, footerComponent: Footer, topInset, snapPoints, index = 0, onChange },
  ref,
) {
  useEffect(() => {
    if (index >= 0) onChange?.(index, 0, 0);
    // The opening happens once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useImperativeHandle(ref, () => ({
    expand: noop,
    collapse: noop,
    close: noop,
    snapToIndex: noop,
    snapToPosition: noop,
    forceClose: noop,
  }));
  return (
    <View testID="bottom-sheet" {...({ dataSet: { topInset: String(topInset ?? 0), snapPoints: JSON.stringify(snapPoints ?? []) } } as object)}>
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
// The sheet above does not draw its handle; the wrapper only needs the name to exist.
export const BottomSheetHandle = () => null;
export const BottomSheetTextInput = View;
export type BottomSheetBackdropProps = Record<string, unknown>;
export const useBottomSheet = () => ({ expand: noop, collapse: noop, close: noop, snapToIndex: noop });
