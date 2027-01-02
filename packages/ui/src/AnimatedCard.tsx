import React, { useEffect, useRef } from 'react';
import { Animated, Easing, ViewStyle } from 'react-native';
import { Motion, useMotion } from './motion';

interface AnimatedCardProps {
  children: React.ReactNode;
  /** Wait before coming in, for a cascade. Capped, so the last card is never late. */
  delay?: number;
  /** Capped by the motion level of the phone. */
  duration?: number;
  className?: string;
  style?: ViewStyle;
}

/**
 * Card that fades in and slides up on mount, or is simply there at the basic
 * motion level. The caps are for the cascades: with delays of up to 600 ms the
 * button at the end of a form took a second to show (TG-457).
 */
export function AnimatedCard({
  children,
  delay = 0,
  duration = 400,
  className,
  style,
}: AnimatedCardProps) {
  const { enter } = useMotion();
  // What the card starts from is decided on mount: a level that changes later
  // must not hide a card that is already on screen.
  const start = useRef(enter).current;
  const opacity = useRef(new Animated.Value(start.ms === 0 ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(start.shift)).current;

  useEffect(() => {
    if (start.ms === 0) return;
    const config = {
      duration: Math.min(duration, start.ms),
      delay: Math.min(delay, start.maxDelayMs),
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    };
    const animation = Animated.parallel([
      Motion.timing(opacity, { toValue: 1, ...config }),
      Motion.timing(translateY, { toValue: 0, ...config }),
    ]);
    animation.start();
    // Mount only: a new delay (the index of a list row) must not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View
      className={className}
      style={[{ opacity, transform: [{ translateY }] }, style]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Staggered list animation: each child comes in a little after the one before.
 */
export function StaggeredList({
  children,
  staggerDelay = 40,
}: {
  children: React.ReactNode[];
  staggerDelay?: number;
}) {
  return (
    <>
      {React.Children.map(children, (child, index) => (
        <AnimatedCard key={index} delay={index * staggerDelay}>
          {child}
        </AnimatedCard>
      ))}
    </>
  );
}
