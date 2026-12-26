// On a phone React Native itself is compiled with NativeWind's JSX, so an animated view takes its
// classes; the browser's comes compiled already and drops them.
import React, { forwardRef } from 'react';
import { Image, Text, View } from 'react-native-web';
import RNWAnimated from 'react-native-web/dist/exports/Animated';
import { cssInterop } from 'react-native-css-interop';

const withClasses = (Component) => {
  const Plain = forwardRef((props, ref) => <Component {...props} ref={ref} />);
  cssInterop(Plain, { className: 'style' });
  const Styled = forwardRef(({ className, ...props }, ref) => <Plain {...props} ref={ref} className={className} />);
  return RNWAnimated.createAnimatedComponent(Styled);
};

export default { ...RNWAnimated, View: withClasses(View), Text: withClasses(Text), Image: withClasses(Image) };
