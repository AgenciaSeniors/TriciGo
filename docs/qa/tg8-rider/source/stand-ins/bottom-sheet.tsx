// @gorhom/bottom-sheet standing still at the snap point it was given.
import React, { forwardRef, useImperativeHandle } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

type Props = Record<string, any>;
const noop = () => undefined;

const points = (snap: number | string | undefined, tall: number) =>
  typeof snap === 'string' ? (Number.parseFloat(snap) / 100) * tall : snap ?? tall / 2;

const BottomSheet = forwardRef<unknown, Props>(function BottomSheet(
  { children, footerComponent: Footer, snapPoints, index = 0, topInset = 0, backgroundStyle, handleIndicatorStyle, handleComponent: Handle }, ref,
) {
  useImperativeHandle(ref, () => ({ expand: noop, collapse: noop, close: noop, snapToIndex: noop, snapToPosition: noop, forceClose: noop }));
  const tall = useWindowDimensions().height - topInset;
  const list = (Array.isArray(snapPoints) ? snapPoints : snapPoints?.value ?? []) as Array<number | string>;
  if (index < 0) return null;
  return (
    <View style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, height: points(list[index], tall), backgroundColor: '#fff', borderTopLeftRadius: 15, borderTopRightRadius: 15, overflow: 'hidden' }, backgroundStyle]}>
      {Handle ? <Handle /> : <View style={{ alignItems: 'center', padding: 10 }}><View style={[{ width: 32, height: 4, borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.75)' }, handleIndicatorStyle]} /></View>}
      <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
      {Footer ? <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}><Footer animatedFooterPosition={{ value: 0 }} /></View> : null}
    </View>
  );
});

export default BottomSheet;
export const BottomSheetModal = BottomSheet;
export const BottomSheetModalProvider = ({ children }: Props) => <>{children}</>;
export const BottomSheetView = ({ children, ...rest }: Props) => <View {...rest}>{children}</View>;
export const BottomSheetScrollView = ({ children, ...rest }: Props) => <ScrollView {...rest}>{children}</ScrollView>;
export const BottomSheetFlatList = ScrollView;
export const BottomSheetBackdrop = () => null;
export const BottomSheetFooter = ({ children }: Props) => <View>{children}</View>;
export const BottomSheetTextInput = View;
export const useBottomSheet = () => ({ expand: noop, collapse: noop, close: noop, snapToIndex: noop });
