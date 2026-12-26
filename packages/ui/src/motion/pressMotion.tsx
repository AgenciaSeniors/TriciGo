import { forwardRef, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type View,
  type ViewStyle,
} from 'react-native';
import { Motion } from './motionAnimated';
import { useMotion } from './motionStore';

type SinkProps = Omit<PressableProps, 'style'> & { className?: string; style?: StyleProp<ViewStyle> };

// Animated has to wrap a component of ours, not Pressable: NativeWind turns
// className into style where the JSX names Pressable, and Animated's own JSX is
// not compiled with NativeWind. Wrapping Pressable directly loses every class.
const PlainPressable = forwardRef<View, SinkProps>(function PlainPressable(props, ref) {
  return <Pressable ref={ref} {...props} />;
});
const AnimatedPressable = Animated.createAnimatedComponent(PlainPressable);

type PressHandler = ((event: GestureResponderEvent) => void) | null | undefined;

/** The scale of a control that sinks a little under the finger. */
export function usePressMotion(onPressIn?: PressHandler, onPressOut?: PressHandler) {
  const { press } = useMotion();
  const scale = useRef(new Animated.Value(1)).current;

  const to = useCallback((toValue: number, duration: number) => {
    if (duration === 0) {
      scale.setValue(1);
      return;
    }
    Motion.timing(scale, { toValue, duration, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [scale]);

  const pressed = useRef(false);
  const release = useCallback(() => {
    if (!pressed.current) return;
    pressed.current = false;
    to(1, press.outMs);
  }, [to, press]);

  const handlePressIn = useCallback((event: GestureResponderEvent) => {
    pressed.current = true;
    to(press.scale, press.inMs);
    onPressIn?.(event);
  }, [to, press, onPressIn]);

  const handlePressOut = useCallback((event: GestureResponderEvent) => {
    release();
    onPressOut?.(event);
  }, [release, onPressOut]);

  return { scale, release, onPressIn: handlePressIn, onPressOut: handlePressOut };
}

/**
 * A Pressable that sinks under the finger: a button, a card, a chip in a list.
 * Purely visual: onPress fires as always, and the caller's own onPressIn and
 * onPressOut still run. `style` is a plain style, not a function of the pressed
 * state, because it carries an animated value.
 */
export function PressSink({ style, onPressIn, onPressOut, ...props }: SinkProps) {
  const sink = usePressMotion(onPressIn, onPressOut);
  const { scale, release } = sink;
  // The same object every render: NativeWind recomputes the styles when it changes.
  const pressStyle = useMemo(() => ({ transform: [{ scale }] }), [scale]);

  // A control disabled under the finger may never hear the release.
  const disabled = !!props.disabled;
  useEffect(() => { if (disabled) release(); }, [disabled, release]);

  return (
    <AnimatedPressable
      {...props}
      style={[style, pressStyle]}
      onPressIn={sink.onPressIn}
      onPressOut={sink.onPressOut}
    />
  );
}
