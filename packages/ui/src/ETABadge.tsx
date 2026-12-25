import React, { useEffect, useRef } from 'react';
import { View, Animated, useColorScheme } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { Text } from './Text';
import { Motion, useMotionLevel } from './motion';

export interface ETABadgeProps {
  /** ETA label text (e.g. "Llega en ~5 min") */
  label: string;
  /** Whether ETA is being recalculated */
  isCalculating?: boolean;
  /** Pulse animation when ETA < 3 min */
  urgent?: boolean;
  /**
   * Visual variant. `'auto'` (default) picks `'dark'` or `'light'` based on
   * the OS color scheme. Pass an explicit `'light'`/`'dark'` only when the
   * surrounding surface forces a specific palette.
   */
  variant?: 'light' | 'dark' | 'auto';
  className?: string;
}

/**
 * Another animation, not `setValue(1)`: the phone says a moment later where the one that was cut had
 * got to, and React Native writes it over what was set meanwhile. The badge stayed dim.
 */
const goBack = (value: Animated.Value) => { Motion.timing(value, { toValue: 1, duration: 120, useNativeDriver: true }).start(); };

export function ETABadge({
  label,
  isCalculating = false,
  urgent = false,
  variant = 'auto',
  className,
}: ETABadgeProps) {
  const colorScheme = useColorScheme();
  const pulseAnim = useRef(new Animated.Value(1)).current;
  // UX: when ETA is being recalculated, the hourglass icon alone is too
  // subtle — riders stare at a stale number and wonder if the data froze.
  // A gentle opacity pulse on the badge says "we're still working on it"
  // without shouting. Same clarity gain as the skeleton loaders elsewhere.
  const calcOpacity = useRef(new Animated.Value(1)).current;
  const still = useMotionLevel() === 'basic';

  useEffect(() => {
    if (urgent && !still) {
      const animation = Motion.loop(
        Animated.sequence([
          Motion.timing(pulseAnim, {
            toValue: 1.05,
            duration: 800,
            useNativeDriver: true,
          }),
          Motion.timing(pulseAnim, {
            toValue: 1,
            duration: 800,
            useNativeDriver: true,
          }),
        ]),
      );
      animation.start();
      return () => animation.stop();
    } else {
      goBack(pulseAnim);
    }
  }, [urgent, still, pulseAnim]);

  useEffect(() => {
    if (isCalculating && !still) {
      const anim = Motion.loop(
        Animated.sequence([
          Motion.timing(calcOpacity, { toValue: 0.55, duration: 700, useNativeDriver: true }),
          Motion.timing(calcOpacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      );
      anim.start();
      return () => anim.stop();
    } else {
      goBack(calcOpacity);
    }
  }, [isCalculating, still, calcOpacity]);

  // `'auto'` follows the OS theme so a badge dropped on a dark-mode
  // surface (e.g. RideActiveView's status panel) never lands as a
  // washed-out cream pill on a near-black background. Callers can still
  // force a variant when they own the surface color directly.
  const resolvedVariant: 'light' | 'dark' =
    variant === 'auto' ? (colorScheme === 'dark' ? 'dark' : 'light') : variant;
  const isDark = resolvedVariant === 'dark';
  // Light variant uses a solid white pill with an orange hairline border
  // so the orange text + icon read at the WCAG-AA contrast level on any
  // light surface; bg-primary-50 alone was too close to the orange tones.
  const bgClass = isDark ? 'bg-cuban-dark-elev1' : 'bg-white border border-primary-200';
  // TG-103: the brand orange in both variants, not Tailwind's orange-500/600.
  // The icon reads at 3.3:1 on the white pill and 5.3:1 on the navy one; the
  // label carries the ETA in text.
  const iconColor = colors.brand.orange;
  const textColorProp = isDark ? 'inverse' : 'primary';

  return (
    <Animated.View
      accessible
      accessibilityRole="timer"
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      // With letters at 200 % the label is wider than the phone: it goes on to a second line
      // instead of losing both ends (TG-8). The corners are a pill's on one line.
      style={{ maxWidth: '100%', transform: [{ scale: pulseAnim }], opacity: calcOpacity }}
      className={`flex-row items-center rounded-3xl px-4 py-2.5 ${bgClass} ${className ?? ''}`}
    >
      <Ionicons
        name={isCalculating ? 'hourglass-outline' : 'time-outline'}
        size={18}
        color={iconColor}
      />
      <Text
        variant="body"
        color={textColorProp}
        className="ml-2 font-semibold"
        style={{ flexShrink: 1 }}
      >
        {label}
      </Text>
    </Animated.View>
  );
}
