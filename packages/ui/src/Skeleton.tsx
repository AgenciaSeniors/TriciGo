import React, { useEffect, useRef } from 'react';
import { View, Animated, ViewStyle } from 'react-native';
import { useColorScheme } from 'nativewind';
import { colors } from '@tricigo/theme';
import { Motion, useMotionLevel } from './motion';

/**
 * The pulse, from max down to min and back. colors.skeleton reaches 3:1 against
 * every surface a placeholder is drawn on at min (TG-115); the old pulse went
 * down to 0.4 and left the bars at about 1.05:1.
 */
export const SKELETON_OPACITY = { min: 0.85, max: 1 } as const;

interface SkeletonProps {
  width?: number | string;
  height?: number;
  borderRadius?: number;
  className?: string;
  style?: ViewStyle;
  /** The screen's theme. Without it, NativeWind's colour scheme decides. */
  mode?: 'light' | 'dark';
  testID?: string;
}

/**
 * Animated skeleton placeholder for loading states.
 * Smooth pulse animation between low and high opacity; a still block at the
 * basic motion level.
 */
export function Skeleton({
  width = '100%',
  height = 16,
  borderRadius = 8,
  className,
  style,
  mode,
  testID,
}: SkeletonProps) {
  const { colorScheme } = useColorScheme();
  const isDark = (mode ?? colorScheme) === 'dark';
  const opacity = useRef(new Animated.Value(SKELETON_OPACITY.max)).current;
  const still = useMotionLevel() === 'basic';

  useEffect(() => {
    if (still) {
      opacity.setValue(SKELETON_OPACITY.max);
      return;
    }
    const anim = Motion.loop(
      Animated.sequence([
        Motion.timing(opacity, { toValue: SKELETON_OPACITY.min, duration: 900, useNativeDriver: true }),
        Motion.timing(opacity, { toValue: SKELETON_OPACITY.max, duration: 900, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity, still]);

  return (
    <Animated.View
      testID={testID}
      className={className}
      style={[
        {
          width: width as any,
          height,
          borderRadius,
          backgroundColor: isDark ? colors.skeleton.dark : colors.skeleton.light,
          opacity,
        },
        style,
      ]}
    />
  );
}

/** Skeleton for a card with title + 2-3 lines */
export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <View className="bg-neutral-100 dark:bg-cuban-dark-elev1 rounded-xl p-4 mb-3">
      <Skeleton width="40%" height={14} className="mb-3" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? '60%' : '100%'} height={12} className="mb-2" />
      ))}
    </View>
  );
}

/** Skeleton for a list item (icon + text + value) */
export function SkeletonListItem() {
  return (
    <View className="flex-row items-center py-3 border-b border-neutral-100 dark:border-neutral-800">
      <Skeleton width={40} height={40} borderRadius={20} />
      <View className="flex-1 ml-3">
        <Skeleton width="70%" height={14} className="mb-1" />
        <Skeleton width="40%" height={10} />
      </View>
      <Skeleton width={60} height={14} />
    </View>
  );
}

/** Skeleton for balance badge */
export function SkeletonBalance() {
  return (
    <View className="bg-primary-50 dark:bg-cuban-dark-elev1 rounded-2xl p-5 mb-6">
      <Skeleton width="30%" height={12} className="mb-2" />
      <Skeleton width="50%" height={28} className="mb-1" />
      <Skeleton width="35%" height={10} />
    </View>
  );
}
