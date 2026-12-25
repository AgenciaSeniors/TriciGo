import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  View,
  Modal,
  Pressable,
  Animated,
  ScrollView,
  StyleSheet,
  PanResponder,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Motion } from '@tricigo/ui/motion';
import { useTokens } from '@/hooks/useTokens';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { colors, darkColors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { useThemeStore } from '@/stores/theme.store';

interface OnboardingOverlayProps {
  onComplete: () => void;
}

interface OnboardingStep {
  icon: keyof typeof Ionicons.glyphMap;
  titleKey: string;
  descKey: string;
}

const STEPS: OnboardingStep[] = [
  { icon: 'rocket-outline', titleKey: 'onboarding.slide1_title', descKey: 'onboarding.slide1_desc' },
  { icon: 'car-sport-outline', titleKey: 'onboarding.slide2_title', descKey: 'onboarding.slide2_desc' },
  { icon: 'shield-checkmark-outline', titleKey: 'onboarding.slide3_title', descKey: 'onboarding.slide3_desc' },
  { icon: 'wallet-outline', titleKey: 'onboarding.slide4_title', descKey: 'onboarding.slide4_desc' },
];

/**
 * How long a step ignores another tap. Two quick taps on "Siguiente" landed on
 * "Comenzar", which takes its place on the last step, and closed the tour.
 */
const STEP_GUARD_MS = 450;

export function OnboardingOverlay({ onComplete }: OnboardingOverlayProps) {
  const { t } = useTranslation('rider');
  const insets = useSafeAreaInsets();
  const tokens = useTokens();
  const scroll = useRef<ScrollView>(null);
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const [currentStep, setCurrentStep] = useState(0);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const slideAnim = useRef(new Animated.Value(0)).current;
  const iconScaleAnim = useRef(new Animated.Value(1)).current;

  // Animated dot widths — one per step
  const dotWidths = useRef(STEPS.map((_, i) => new Animated.Value(i === 0 ? 24 : 8))).current;

  // A reader who scrolled to Next should see the new step from its start.
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [currentStep]);

  // Animate dots whenever currentStep changes
  useEffect(() => {
    STEPS.forEach((_, i) => {
      // Guard for noUncheckedIndexedAccess — dotWidths is built from
      // STEPS.map so the index is always present, but satisfy TS.
      const dot = dotWidths[i];
      if (!dot) return;
      Motion.spring(dot, {
        toValue: i === currentStep ? 24 : 8,
        damping: 20,
        stiffness: 200,
        useNativeDriver: false, // width cannot use native driver
      }).start();
    });

    // Icon entrance bounce on step change
    iconScaleAnim.setValue(0.5);
    Motion.spring(iconScaleAnim, {
      toValue: 1,
      damping: 20,
      stiffness: 200,
      useNativeDriver: true,
    }).start();
  }, [currentStep, dotWidths, iconScaleAnim]);

  // A timer and not a time: the phone's clock can jump.
  const changing = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (changing.current) clearTimeout(changing.current); }, []);

  const animateTransition = useCallback(
    (nextStep: number, reverse = false) => {
      changing.current = setTimeout(() => { changing.current = null; }, STEP_GUARD_MS);
      // Fade out current step
      Motion.timing(fadeAnim, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start(() => {
        setCurrentStep(nextStep);
        // Slide in new step from left (reverse) or right (forward)
        slideAnim.setValue(reverse ? -300 : 300);
        Animated.parallel([
          Motion.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }),
          Motion.spring(slideAnim, { toValue: 0, friction: 8, useNativeDriver: true }),
        ]).start();
      });
    },
    [fadeAnim, slideAnim],
  );

  const handleNext = useCallback(() => {
    if (changing.current) return;
    if (currentStep < STEPS.length - 1) {
      animateTransition(currentStep + 1);
    } else {
      onComplete();
    }
  }, [currentStep, animateTransition, onComplete]);

  const handlePrev = useCallback(() => {
    if (changing.current) return;
    if (currentStep > 0) {
      animateTransition(currentStep - 1, true);
    }
  }, [currentStep, animateTransition]);

  const handleSkip = useCallback(() => {
    onComplete();
  }, [onComplete]);

  // Android's back button, which did nothing: one step back, and out from the
  // first one. Two quick presses are one, or the second would close the tour.
  const handleBack = useCallback(() => {
    if (changing.current) return;
    if (currentStep > 0) handlePrev();
    else onComplete();
  }, [currentStep, handlePrev, onComplete]);

  // Refs to always have latest handlers for PanResponder
  const handleNextRef = useRef(handleNext);
  handleNextRef.current = handleNext;
  const handlePrevRef = useRef(handlePrev);
  handlePrevRef.current = handlePrev;

  // Swipe gesture support for horizontal navigation
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) =>
        Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy),
      onPanResponderRelease: (_, gestureState) => {
        if (Math.abs(gestureState.dy) >= Math.abs(gestureState.dx)) return;
        if (gestureState.dx < -50) handleNextRef.current();
        else if (gestureState.dx > 50) handlePrevRef.current();
      },
    }),
  ).current;

  // Bugfix: `STEPS[currentStep]` is typed `Step | undefined` under
  // noUncheckedIndexedAccess. In practice `currentStep` is clamped by
  // the reducer to a valid index, but a quick "Next" tap past the end
  // would otherwise render `undefined` and crash on .titleKey. Render
  // nothing cleanly in that edge case.
  const step = STEPS[currentStep];
  const isLastStep = currentStep === STEPS.length - 1;
  if (!step) return null;

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleBack}
    >
      <ScrollView
        ref={scroll}
        style={styles.backdrop}
        contentContainerStyle={[
          styles.container,
          {
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 16,
            paddingLeft: insets.left + 16,
            paddingRight: insets.right + 16,
          },
        ]}
      >
        <View style={[styles.card, { backgroundColor: tokens.bg.elev1, paddingTop: isLastStep ? 24 : 8 }]}>
          {/* Skip button */}
          {!isLastStep && (
            <Pressable
              style={styles.skipButton}
              onPress={handleSkip}
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.skip')}
            >
              <Text style={[styles.skipText, { color: isDark ? darkColors.text.tertiary : colors.text.tertiary }]}>{t('onboarding.skip', { defaultValue: 'Omitir' })}</Text>
            </Pressable>
          )}

          <Animated.View
            {...panResponder.panHandlers}
            accessibilityLiveRegion="polite"
            style={[styles.content, { opacity: fadeAnim, transform: [{ translateX: slideAnim }] }]}
          >
            {/* Icon with entrance bounce */}
            <Animated.View
              style={[
                styles.iconCircle,
                { backgroundColor: isDark ? tokens.bg.elev2 : colors.primary[50], transform: [{ scale: iconScaleAnim }] },
              ]}
            >
              <Ionicons name={step.icon} size={48} color={colors.brand.orange} />
            </Animated.View>

            {/* Title */}
            <Text style={[styles.title, { color: tokens.ink.primary }]} accessibilityRole="header">{t(step.titleKey)}</Text>

            {/* Description */}
            <Text style={[styles.description, { color: tokens.ink.secondary }]}>{t(step.descKey)}</Text>
          </Animated.View>

          {/* Animated dots indicator */}
          <View
            style={styles.dotsRow}
            accessible
            accessibilityRole="image"
            accessibilityLabel={t('onboarding.step_n_of_total', { step: currentStep + 1, total: STEPS.length })}
          >
            {STEPS.map((_, i) => (
              <Animated.View
                key={i}
                style={[
                  styles.dot,
                  {
                    width: dotWidths[i],
                    backgroundColor: i === currentStep ? tokens.accent.orange : tokens.ink.subtle,
                  },
                ]}
              />
            ))}
          </View>

          {/* Action button */}
          <Button
            title={isLastStep ? t('onboarding.start', { defaultValue: 'Comenzar' }) : t('onboarding.next', { defaultValue: 'Siguiente' })}
            onPress={handleNext}
            fullWidth
            accessibilityRole="button"
            accessibilityLabel={isLastStep ? t('onboarding.start') : t('onboarding.next')}
          />
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.surface.overlay,
  },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingBottom: 16,
    alignItems: 'center',
  },
  skipButton: {
    alignSelf: 'flex-end',
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'flex-end',
    padding: 4,
  },
  skipText: {
    fontSize: 14,
    color: colors.text.tertiary,
    fontWeight: '500',
  },
  content: {
    alignItems: 'center',
    width: '100%',
  },
  iconCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  title: {
    fontSize: 22,
    fontFamily: 'BricolageGrotesque_700Bold',
    letterSpacing: -0.5,
    textAlign: 'center',
    marginBottom: 12,
  },
  description: {
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 28,
    paddingHorizontal: 8,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 24,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  // dotActive/dotInactive removed — now driven by Animated.Value per dot
});
