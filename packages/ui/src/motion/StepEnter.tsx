import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, type StyleProp, type ViewStyle } from 'react-native';
import { Motion } from './motionAnimated';
import { useMotion } from './motionStore';

export interface StepEnterProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** How far it rises, in dp. 0 for a panel with a map in it. */
  shift?: number;
  /** Simply there, without coming in: the first panel of the app. */
  skip?: boolean;
}

/**
 * A panel that takes the place of another one. Give it a `key` that changes
 * with the step: it mounts transparent and comes in once.
 *
 * It replaces a fade that ran on a wrapper that stayed mounted: the new panel
 * was drawn whole, then blinked out and came back (TG-457).
 */
export function StepEnter({ children, style, shift, skip = false }: StepEnterProps) {
  const { enter } = useMotion();
  // Decided on mount: a level that changes later must not hide a panel in use.
  const start = useRef({ ms: skip ? 0 : enter.ms, shift: shift ?? enter.shift }).current;
  const progress = useRef(new Animated.Value(start.ms === 0 ? 1 : 0)).current;
  const translateY = useRef(progress.interpolate({ inputRange: [0, 1], outputRange: [start.shift, 0] })).current;

  useEffect(() => {
    if (start.ms === 0) return;
    const animation = Motion.timing(progress, {
      toValue: 1,
      duration: start.ms,
      easing: Easing.out(Easing.cubic),
      // Not the native driver. On a slow phone the guard below cuts an animation that has not ended,
      // and a native one answers later with the value it had: the home stayed blank after a trip.
      useNativeDriver: false,
    });
    animation.start();
    // A trip panel can never stay invisible because an animation got lost.
    const ensure = setTimeout(() => progress.setValue(1), start.ms + 300);
    return () => {
      clearTimeout(ensure);
      animation.stop();
    };
  }, [progress, start]);

  return (
    <Animated.View style={[style, { opacity: progress }, start.shift === 0 ? null : { transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}
