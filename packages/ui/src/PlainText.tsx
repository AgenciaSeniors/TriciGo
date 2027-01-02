import { useSyncExternalStore } from 'react';
import { Dimensions, PixelRatio, Platform, Text, type TextProps } from 'react-native';

const onSizeChange = (changed: () => void) => {
  if (Platform.OS !== 'ios') return () => undefined;
  const listener = Dimensions.addEventListener('change', changed);
  return () => listener.remove();
};
/**
 * The person's text size on an iPhone, where a text on screen has to be drawn from
 * scratch when it changes. React Native measures them again (SurfaceHandler), but only
 * in its own copy: the next render of the screen brought back the old boxes, with the
 * letters cut in half until the app was opened again (Mis viajes, 100 % to 194 %).
 */
export const useIosTextSize = () => useSyncExternalStore(onSizeChange, () => (Platform.OS === 'ios' ? PixelRatio.getFontScale() : 1), () => 1);

/** React Native's Text with that, for the pieces that set their own style. The rest use `Text`. */
export function PlainText(props: TextProps) {
  return <Text key={useIosTextSize()} {...props} />;
}
