import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { Motion } from './motionAnimated';
import { useMotion, useMotionLevel } from './motionStore';

/** Something small that lands: it grows into place once, on mount. */
export function PopIn({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { success } = useMotion();
  const start = useRef(success).current;
  const progress = useRef(new Animated.Value(start.ms === 0 ? 1 : 0)).current;
  const scale = useRef(progress.interpolate({ inputRange: [0, 1], outputRange: [start.fromScale, 1] })).current;

  useEffect(() => {
    if (start.ms === 0) return;
    const animation = Motion.timing(progress, {
      toValue: 1,
      duration: start.ms,
      easing: Easing.out(Easing.back(1.6)),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, start]);

  return <Animated.View style={[style, { opacity: progress, transform: [{ scale }] }]}>{children}</Animated.View>;
}

/** The mark of something that worked: top-up, gift, referral. */
export function SuccessMark({ size = 64, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <PopIn style={style}>
      <View
        style={[styles.disc, { width: size, height: size, borderRadius: size / 2 }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Ionicons name="checkmark-circle" size={Math.round(size * 0.64)} color="#16A34A" />
      </View>
    </PopIn>
  );
}

/** How long the mark covers the screen before it gives way. */
export const SUCCESS_OVERLAY_MS = 700;

export interface SuccessOverlayProps {
  /** Already done and paid for: this only shows it. */
  title: string;
  /** Called once: after 700 ms, or as soon as the person touches the screen. */
  onDone: () => void;
}

/**
 * Covers the screen for a moment with the mark and a title. What it celebrates
 * has already happened, a touch skips it, and at the basic motion level it does
 * not show at all.
 */
export function SuccessOverlay({ title, onDone }: SuccessOverlayProps) {
  const skip = useRef(useMotionLevel() === 'basic').current;
  const done = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const finish = useRef(() => {
    if (done.current) return;
    done.current = true;
    onDoneRef.current();
  }).current;

  useEffect(() => {
    done.current = false;
    if (skip) {
      finish();
      return;
    }
    const timer = setTimeout(finish, SUCCESS_OVERLAY_MS);
    // Left some other way (the back gesture): there is nothing left to close.
    return () => {
      clearTimeout(timer);
      done.current = true;
    };
  }, [skip, finish]);

  if (skip) return null;

  return (
    <Pressable style={styles.overlay} onPress={finish} accessibilityRole="button" accessibilityLabel={title} testID="success-overlay">
      <SuccessMark size={96} />
      <PopIn>
        <Text style={styles.title}>{title}</Text>
      </PopIn>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  disc: { backgroundColor: 'rgba(22,163,74,0.15)', alignItems: 'center', justifyContent: 'center' },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
    elevation: 50,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 16,
    // The brand navy in both themes: the mark and the title read the same on it.
    backgroundColor: 'rgba(15,15,35,0.94)',
  },
  title: { color: colors.brand.white, fontSize: 22, lineHeight: 28, fontWeight: '700', textAlign: 'center' },
});
