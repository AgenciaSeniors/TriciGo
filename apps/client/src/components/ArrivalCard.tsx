import React, { useEffect, useRef } from 'react';
import { View, Animated, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { Motion } from '@tricigo/ui/motion';
import { Text } from '@tricigo/ui/Text';
import { Avatar } from '@tricigo/ui/Avatar';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';

interface ArrivalCardProps {
  driverName: string;
  driverAvatarUrl?: string | null;
  vehiclePlate?: string | null;
  vehicleDescription?: string;
  /** Height it has without covering the buttons above it. Null: not known yet. */
  room?: number | null;
  onDismiss: () => void;
}

/** What the card takes with letters of the normal size, its margin included. */
const FULL_HEIGHT = 360;
/** The same for the card of a small phone. */
const COMPACT_HEIGHT = 228;
/** It is there for five seconds and says what the panel says: its letters grow up to here. */
const MAX_FONT_SCALE = 1.3;

const AUTO_DISMISS_MS = 5000;

export function ArrivalCard({
  driverName,
  driverAvatarUrl,
  vehiclePlate,
  vehicleDescription,
  room = null,
  onDismiss,
}: ArrivalCardProps) {
  const { t } = useTranslation('rider');
  const { fontScale } = useWindowDimensions();
  const letters = Math.min(MAX_FONT_SCALE, Math.max(1, fontScale || 1));
  const compact = room !== null && room < FULL_HEIGHT * letters;
  const slideAnim = useRef(new Animated.Value(300)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const checkScaleAnim = useRef(new Animated.Value(0)).current;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    // Slide up + fade in
    Animated.parallel([
      Motion.spring(slideAnim, {
        toValue: 0,
        tension: 60,
        friction: 7,
        useNativeDriver: true,
      }),
      Motion.timing(opacityAnim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }),
    ]).start();

    // Checkmark bounce (delayed)
    const checkTimer = setTimeout(() => {
      Motion.spring(checkScaleAnim, {
        toValue: 1,
        tension: 80,
        friction: 4,
        useNativeDriver: true,
      }).start();
    }, 300);

    // Auto-dismiss
    const dismissTimer = setTimeout(() => {
      Motion.timing(opacityAnim, {
        toValue: 0,
        duration: 400,
        useNativeDriver: true,
      }).start(() => onDismissRef.current());
    }, AUTO_DISMISS_MS);

    return () => {
      clearTimeout(checkTimer);
      clearTimeout(dismissTimer);
    };
    // onDismiss is stored in ref so it doesn't need to be in deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slideAnim, opacityAnim, checkScaleAnim]);

  const handleTap = () => {
    Motion.timing(opacityAnim, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start(() => onDismiss());
  };

  // Not even the small one fits: it would cover the SOS and the call button over the panel, which
  // already says that the driver is there.
  if (room !== null && room < COMPACT_HEIGHT * letters) return null;

  return (
    <Pressable onPress={handleTap} style={[styles.overlay, compact && styles.overlayCompact]}>
      <Animated.View
        testID="arrival-card"
        style={[
          styles.card,
          compact && styles.cardCompact,
          {
            opacity: opacityAnim,
            transform: [{ translateY: slideAnim }],
          },
        ]}
      >
        {/* On a small phone the checkmark is next to the title */}
        <View style={compact ? styles.headCompact : styles.head}>
          <Animated.View style={{ transform: [{ scale: checkScaleAnim }] }}>
            <Ionicons name="checkmark-circle" size={compact ? 28 : 48} color="#fff" />
          </Animated.View>
          <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.title, compact && styles.titleCompact]}>
            {t('ride.driver_here_title', { defaultValue: '¡Tu conductor ha llegado!' })}
          </Text>
        </View>
        <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.subtitle, compact && styles.subtitleCompact]}>{t('ride.driver_here_subtitle', { defaultValue: 'Dirígete al punto de recogida' })}</Text>

        {/* Driver info row */}
        <View style={[styles.driverRow, compact && styles.driverRowCompact]}>
          {/* The shared avatar, inside a white ring (64 px with the ring) */}
          <View style={[styles.avatarRing, compact && styles.avatarRingCompact]}>
            <Avatar uri={driverAvatarUrl} name={driverName} size={compact ? 50 : 58} decorative />
          </View>
          <View style={styles.driverInfo}>
            <Text maxFontSizeMultiplier={MAX_FONT_SCALE} numberOfLines={1} style={styles.driverName}>{driverName}</Text>
            {vehicleDescription ? (
              <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={styles.vehicleText} numberOfLines={1}>{vehicleDescription}</Text>
            ) : null}
            {vehiclePlate ? (
              <View style={styles.plateBadge}>
                <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={styles.plateText}>{vehiclePlate}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Tap to dismiss hint */}
        <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.dismissHint, compact && styles.dismissHintCompact]}>{t('ride.tap_to_dismiss', { defaultValue: 'Toca para cerrar' })}</Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 100,
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  card: {
    // White reads on it at 7.7:1; on the old green it was 3.3:1, and 1.9:1 for the last line.
    backgroundColor: colors.success.dark,
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 10,
  },
  cardCompact: { padding: 16 },
  overlayCompact: { paddingBottom: 12 },
  head: { alignItems: 'center', gap: 8, marginBottom: 4 },
  headCompact: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  title: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  titleCompact: { fontSize: 18, flexShrink: 1 },
  subtitleCompact: { marginBottom: 8 },
  driverRowCompact: { padding: 8 },
  avatarRingCompact: { width: 56, height: 56, borderRadius: 28 },
  dismissHintCompact: { marginTop: 6 },
  subtitle: {
    color: colors.brand.white,
    fontSize: 14,
    marginBottom: 20,
    textAlign: 'center',
  },
  driverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 14,
    padding: 12,
    gap: 12,
  },
  avatarRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: '#fff',
  },
  driverInfo: {
    flex: 1,
  },
  driverName: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 2,
  },
  vehicleText: {
    color: colors.brand.white,
    fontSize: 13,
    marginBottom: 4,
  },
  plateBadge: {
    backgroundColor: 'rgba(0,0,0,0.3)',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  plateText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 1.5,
  },
  dismissHint: {
    color: colors.brand.white,
    fontSize: 12,
    marginTop: 12,
  },
});
