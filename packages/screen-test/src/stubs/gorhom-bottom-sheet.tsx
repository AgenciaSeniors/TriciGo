// Screen tests — stand-in for @gorhom/bottom-sheet. The real one needs
// react-native-reanimated and react-native-gesture-handler, which only run on a
// device. Here a sheet is always open: it renders its children in a plain View.
import React, { forwardRef, useImperativeHandle } from 'react';
import { ScrollView, View } from 'react-native';

// Only children matter here; the sheet's other props (snapPoints, index...) are ignored.
type Props = { children?: React.ReactNode };

const noop = () => undefined;

const BottomSheet = forwardRef<unknown, Props>(function BottomSheet({ children }, ref) {
  useImperativeHandle(ref, () => ({
    expand: noop,
    collapse: noop,
    close: noop,
    snapToIndex: noop,
    snapToPosition: noop,
    forceClose: noop,
  }));
  return <View>{children}</View>;
});

export default BottomSheet;
export const BottomSheetModal = BottomSheet;
export const BottomSheetModalProvider = ({ children }: Props) => <>{children}</>;
export const BottomSheetView = ({ children }: Props) => <View>{children}</View>;
export const BottomSheetScrollView = ({ children }: Props) => <ScrollView>{children}</ScrollView>;
export const BottomSheetFlatList = ScrollView;
export const BottomSheetBackdrop = () => null;
export const BottomSheetTextInput = View;
export type BottomSheetBackdropProps = Record<string, unknown>;
export const useBottomSheet = () => ({ expand: noop, collapse: noop, close: noop, snapToIndex: noop });
