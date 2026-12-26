import React, { useEffect, useRef, useMemo } from 'react';
import { View, Animated, Dimensions, StyleSheet } from 'react-native';
import { colors } from '@tricigo/theme';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import { useThemeStore } from '@/stores/theme.store';

/** The orange of the brand, its ink on that theme and two of its greys (TG-8). */
const COLORS = {
  light: [colors.brand.orange, colors.brand.black, colors.neutral[500], colors.neutral[300]],
  dark: [colors.brand.orange, colors.brand.white, colors.neutral[300], colors.neutral[500]],
} as const;
/** None at the basic motion level: with reduce motion on, 30 pieces crossing the screen is what the person asked not to see. */
const PARTICLES = { full: 30, simple: 14, basic: 0 } as const;
const DURATION = 3000;

interface Particle {
  x: Animated.Value;
  y: Animated.Value;
  rotate: Animated.Value;
  opacity: Animated.Value;
  color: string;
  size: number;
}

export function ConfettiOverlay() {
  const palette = COLORS[useThemeStore((s) => s.resolvedScheme)];
  const { width, height } = Dimensions.get('window');
  const count = useRef(PARTICLES[useMotionLevel()]).current;

  const particles = useMemo<Particle[]>(() => {
    return Array.from({ length: count }, (_, i) => ({
      x: new Animated.Value(width / 2 + (Math.random() - 0.5) * 60),
      y: new Animated.Value(height * 0.6),
      rotate: new Animated.Value(0),
      opacity: new Animated.Value(1),
      color: palette[i % palette.length]!,
      size: 4 + Math.random() * 6,
    }));
  }, []);

  useEffect(() => {
    const animations = particles.map((p) => {
      const targetX = (Math.random() - 0.5) * width * 0.8;
      const peakY = -(height * 0.3 + Math.random() * height * 0.2);
      const landY = height * 0.3 + Math.random() * height * 0.4;

      return Animated.parallel([
        // Horizontal spread
        Motion.timing(p.x, {
          toValue: width / 2 + targetX,
          duration: DURATION,
          useNativeDriver: true,
        }),
        // Vertical: launch up then fall down (use sequence for gravity effect)
        Animated.sequence([
          Motion.timing(p.y, {
            toValue: height * 0.6 + peakY,
            duration: DURATION * 0.35,
            useNativeDriver: true,
          }),
          Motion.timing(p.y, {
            toValue: height * 0.6 + landY,
            duration: DURATION * 0.65,
            useNativeDriver: true,
          }),
        ]),
        // Rotation
        Motion.timing(p.rotate, {
          toValue: 360 + Math.random() * 720,
          duration: DURATION,
          useNativeDriver: true,
        }),
        // Fade out in last third
        Animated.sequence([
          Motion.delay(DURATION * 0.6),
          Motion.timing(p.opacity, {
            toValue: 0,
            duration: DURATION * 0.4,
            useNativeDriver: true,
          }),
        ]),
      ]);
    });

    const anim = Animated.parallel(animations);
    anim.start();
    return () => anim.stop();
  }, []);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {particles.map((p, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            width: p.size,
            height: p.size,
            borderRadius: p.size / 2,
            backgroundColor: p.color,
            transform: [
              { translateX: p.x },
              { translateY: p.y },
              {
                rotate: p.rotate.interpolate({
                  inputRange: [0, 360],
                  outputRange: ['0deg', '360deg'],
                }),
              },
            ],
            opacity: p.opacity,
          }}
        />
      ))}
    </View>
  );
}
