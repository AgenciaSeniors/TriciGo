// ============================================================
// TriciGo — DriverInfoMiniCard (BUG-293 redesign)
//
// Round 3 QA reported this card "feo" — a small chip with a 24×24
// avatar floating in a mostly-empty white box. This redesign turns it
// into the searching-state hero: pulsing search header, prominent
// driver row (or aggregated count for multi-driver), and the trip
// summary (pickup / dropoff / fare estimate) so the rider isn't
// staring at empty whitespace while they wait.
//
// Backward compat: all existing props remain. New trip-summary props
// are optional — caller can opt in. The container styling now uses
// the Cuban Modern surface tokens so it sits coherently above the map.
// ============================================================

import React, { useEffect, useRef } from 'react';
import { View, Animated, ScrollView, StyleSheet } from 'react-native';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import { Text } from '@tricigo/ui/Text';
import { Avatar } from '@tricigo/ui/Avatar';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { formatRating, MAP_THEME } from '@tricigo/utils';
import { colors, darkColors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import { useShownAddress } from '@/lib/useShownAddress';
import type { SearchingDriverPresence } from '@tricigo/types';

interface DriverInfoMiniCardProps {
  /** Drivers with the offer open on screen; their names and photos fill the driver row. */
  drivers: SearchingDriverPresence[];
  /**
   * How many drivers the header and badge announce (`searchingDriverCount`), so they match the
   * status line under the card. It can exceed `drivers.length`: a driver who got the offer but
   * has not opened it counts here and has no row. Defaults to `drivers.length`.
   */
  driverCount?: number;
  isSearching: boolean;
  /** BUG-293: optional trip-summary block under the driver section. */
  pickupAddress?: string | null;
  dropoffAddress?: string | null;
  /** Pre-formatted fare label (e.g. "$1,440 CUP" or "$1,440 TRC"), with the discount already taken off. */
  fareDisplay?: string | null;
  /** The fare before the discount, shown struck through next to `fareDisplay`. Omit when there is no discount. */
  fareOriginalDisplay?: string | null;
  /** Pre-formatted ETA string (e.g. "~5 min"). */
  etaLabel?: string | null;
  /** Service type human label (e.g. "Triciclo Básico"). */
  serviceTypeLabel?: string | null;
  /** A delivery (ride_mode = 'cargo'): its own header, and the package and recipient rows (TG-107). */
  isDelivery?: boolean;
  /** Pre-formatted package line of a delivery (e.g. "Paquete pequeño · Documentos"). */
  packageLabel?: string | null;
  /** Who receives a delivery. */
  recipientName?: string | null;
}

function firstName(name: string): string {
  return name.split(' ')[0] ?? name;
}

/** Animated pulsing dot — 3 concentric rings expanding + fading in loop */
function PulsingRadarDot({ color }: { color: string }) {
  const rings = [
    useRef(new Animated.Value(0)).current,
    useRef(new Animated.Value(0)).current,
    useRef(new Animated.Value(0)).current,
  ];
  const still = useMotionLevel() === 'basic';

  useEffect(() => {
    if (still) return;
    // A sequence, so each round waits its delay again.
    const loops = rings.map((ring, i) => Motion.loop(Animated.sequence([
      Motion.timing(ring, { toValue: 1, duration: 2000, delay: i * 600, useNativeDriver: true }),
    ])));
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop, i) => { loop.stop(); rings[i]!.setValue(0); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);

  return (
    <View style={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
      {rings.map((ring, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            width: 10,
            height: 10,
            borderRadius: 5,
            borderWidth: 1.5,
            borderColor: color,
            opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 3] }) }],
          }}
        />
      ))}
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
    </View>
  );
}

/** Compact horizontal chip — used when multiple drivers are reviewing.
 *  Stays close in spirit to the previous chip but slightly larger so it
 *  doesn't disappear into the card. */
function DriverChip({ driver, index, isDark }: { driver: SearchingDriverPresence; index: number; isDark: boolean }) {
  const { t } = useTranslation('rider');
  const slideAnim = useRef(new Animated.Value(20)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Motion.timing(slideAnim, { toValue: 0, duration: 220, delay: index * 70, useNativeDriver: true }),
      Motion.timing(fadeAnim, { toValue: 1, duration: 220, delay: index * 70, useNativeDriver: true }),
    ]).start();
  }, [slideAnim, fadeAnim, index]);

  const chipBg = isDark ? darkColors.background.tertiary : colors.neutral[50];
  const chipBorder = isDark ? darkColors.border.light : colors.neutral[200];
  const chipText = isDark ? darkColors.text.primary : colors.neutral[900];
  const chipMuted = isDark ? darkColors.text.tertiary : colors.neutral[500];

  return (
    <Animated.View
      style={[
        styles.chip,
        { backgroundColor: chipBg, borderColor: chipBorder, opacity: fadeAnim, transform: [{ translateX: slideAnim }] },
      ]}
    >
      <Avatar uri={driver.avatarUrl} name={driver.name} size={30} decorative />
      <Text style={[styles.chipName, { color: chipText }]} numberOfLines={1}>
        {firstName(driver.name)}
      </Text>
      <View style={styles.chipRating}>
        <Ionicons name="star" size={11} color={colors.warning.DEFAULT} />
        <Text style={[styles.chipRatingText, { color: chipMuted }]}>{formatRating(driver.rating, t('rating_new', { ns: 'common', defaultValue: 'Nuevo' }))}</Text>
      </View>
    </Animated.View>
  );
}

/** Prominent single-driver hero row — used when exactly 1 driver is
 *  reviewing the request. Replaces the tiny chip with a 56-px avatar
 *  and a one-line summary so the rider sees who's looking at the trip. */
function DriverHeroRow({ driver, isDark, serviceTypeLabel }: { driver: SearchingDriverPresence; isDark: boolean; serviceTypeLabel?: string | null }) {
  const { t } = useTranslation('rider');
  const fadeAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Motion.timing(fadeAnim, { toValue: 1, duration: 260, useNativeDriver: true }).start();
  }, [fadeAnim]);

  const text = isDark ? darkColors.text.primary : colors.neutral[900];
  const mute = isDark ? darkColors.text.secondary : colors.neutral[500];

  return (
    <Animated.View style={[styles.heroRow, { opacity: fadeAnim }]}>
      <Avatar uri={driver.avatarUrl} name={driver.name} size={56} decorative />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={[styles.heroName, { color: text }]} numberOfLines={1}>
            {driver.name}
          </Text>
          <View style={styles.heroRatingPill}>
            <Ionicons name="star" size={11} color={colors.warning.DEFAULT} />
            <Text style={styles.heroRatingText}>{formatRating(driver.rating, t('rating_new', { ns: 'common', defaultValue: 'Nuevo' }))}</Text>
          </View>
        </View>
        {serviceTypeLabel ? (
          <Text style={[styles.heroService, { color: mute }]} numberOfLines={1}>
            {serviceTypeLabel}
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}

/** A labelled line of the summary: the vehicle, the package, the recipient (TG-107). */
function SummaryDetail({ icon, label, value, color, mute }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color: string; mute: string }) {
  return (
    <View style={styles.summaryRow}>
      <Ionicons name={icon} size={14} color={mute} />
      <Text style={[styles.summaryRowText, { color }]} numberOfLines={1}>
        <Text style={{ color: mute }}>{label} </Text>
        {value}
      </Text>
    </View>
  );
}

/** Pickup / dropoff / vehicle / package / fare / duration summary block. */
function TripSummary({
  pickupAddress,
  dropoffAddress,
  fareDisplay,
  fareOriginalDisplay,
  etaLabel,
  vehicleLabel,
  packageLabel,
  recipientName,
  isDark,
  t,
}: {
  pickupAddress?: string | null;
  dropoffAddress?: string | null;
  fareDisplay?: string | null;
  fareOriginalDisplay?: string | null;
  etaLabel?: string | null;
  /** The vehicle asked for, when no driver row above already names it. */
  vehicleLabel?: string | null;
  packageLabel?: string | null;
  recipientName?: string | null;
  isDark: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const { shownAddress } = useShownAddress();
  if (!pickupAddress && !dropoffAddress && !fareDisplay && !etaLabel && !vehicleLabel && !packageLabel && !recipientName) return null;
  const text = isDark ? darkColors.text.primary : colors.neutral[900];
  const mute = isDark ? darkColors.text.tertiary : colors.neutral[500];
  const divider = isDark ? darkColors.border.light : colors.neutral[200];

  return (
    <View style={[styles.summary, { borderTopColor: divider }]}>
      {pickupAddress ? (
        <View style={styles.summaryRow}>
          {/* The disc of the pickup on the map right above. */}
          <View testID="summary-pickup-dot" style={[styles.summaryDot, { backgroundColor: MAP_THEME[isDark ? 'dark' : 'light'].pickup.disc }]} />
          <Text style={[styles.summaryRowText, { color: text }]} numberOfLines={1}>
            {shownAddress(pickupAddress)}
          </Text>
        </View>
      ) : null}
      {dropoffAddress ? (
        <View style={styles.summaryRow}>
          <View style={[styles.summaryDot, { backgroundColor: colors.brand.orange }]} />
          <Text style={[styles.summaryRowText, { color: text }]} numberOfLines={1}>
            {shownAddress(dropoffAddress)}
          </Text>
        </View>
      ) : null}
      {vehicleLabel ? (
        <SummaryDetail icon="car-outline" label={t('searching.vehicle_label', { defaultValue: 'Vehículo:' })} value={vehicleLabel} color={text} mute={mute} />
      ) : null}
      {packageLabel ? (
        <SummaryDetail icon="cube-outline" label={t('searching.package_label', { defaultValue: 'Paquete:' })} value={packageLabel} color={text} mute={mute} />
      ) : null}
      {recipientName ? (
        <SummaryDetail icon="person-outline" label={t('searching.recipient_label', { defaultValue: 'Para:' })} value={recipientName} color={text} mute={mute} />
      ) : null}
      {(fareDisplay || etaLabel) ? (
        <View style={[styles.summaryFooter, { borderTopColor: divider }]}>
          {fareDisplay ? (
            <View style={styles.summaryFare}>
              <Text style={[styles.summaryFooterLabel, { color: mute }]}>
                {t('ride.estimated_fare', { defaultValue: 'Tarifa estimada' })}
              </Text>
              <View style={styles.fareValueRow}>
                {fareOriginalDisplay ? (
                  <Text style={[styles.summaryFooterOriginal, { color: mute }]}>{fareOriginalDisplay}</Text>
                ) : null}
                <Text style={[styles.summaryFooterValue, { color: text }]}>{fareDisplay}</Text>
              </View>
            </View>
          ) : null}
          {etaLabel ? (
            <View style={styles.summaryDuration}>
              <Text style={[styles.summaryFooterLabel, { color: mute }]}>
                {/* TG-107: it is how long the trip takes, not the wait for a driver. */}
                {t('ride.trip_duration_label', { defaultValue: 'Duración del viaje' })}
              </Text>
              <Text style={[styles.summaryFooterValue, { color: text }]}>{etaLabel}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function DriverInfoMiniCard({
  drivers,
  driverCount,
  isSearching,
  pickupAddress,
  dropoffAddress,
  fareDisplay,
  fareOriginalDisplay,
  etaLabel,
  serviceTypeLabel,
  isDelivery = false,
  packageLabel,
  recipientName,
}: DriverInfoMiniCardProps) {
  const { t } = useTranslation('rider');
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';

  useEffect(() => {
    Motion.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
  }, [fadeAnim]);

  if (!isSearching) return null;

  const count = driverCount ?? drivers.length;
  // The single-driver row already names the vehicle; otherwise the summary does (TG-107).
  const vehicleLabel = drivers.length === 1 ? null : serviceTypeLabel ?? null;
  const hasTripSummary = !!(pickupAddress || dropoffAddress || fareDisplay || etaLabel || vehicleLabel || packageLabel || recipientName);

  // Even with 0 drivers we now show the trip summary while the radar
  // animation runs — that's exactly the "feo" empty card the user
  // complained about. With trip summary present the card carries useful
  // information from the first second of the search.
  if (count === 0 && !hasTripSummary) return null;

  const containerBg = isDark ? darkColors.background.secondary : '#fff';
  const containerBorder = isDark ? darkColors.border.light : colors.neutral[200];
  const headerText = isDark ? darkColors.text.primary : colors.neutral[900];

  const headerCopy =
    count === 0
      ? (isDelivery
          ? t('delivery_trip.looking_for_driver', { defaultValue: 'Buscando quién lleve tu paquete…' })
          : t('searching.looking_for_driver', { defaultValue: 'Buscando conductor cercano…' }))
      : count === 1
        ? t('searching.drivers_viewing', { count, defaultValue: '{{count}} conductor revisando tu solicitud' })
        : t('searching.drivers_viewing_plural', { count });

  return (
    <Animated.View
      style={[
        styles.container,
        { backgroundColor: containerBg, borderColor: containerBorder, opacity: fadeAnim },
      ]}
    >
      {/* Header — pulsing search dot + dynamic count copy + badge */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <PulsingRadarDot color={colors.brand.orange} />
          <Text style={[styles.countText, { color: headerText }]} numberOfLines={2}>
            {headerCopy}
          </Text>
        </View>
        {count > 0 ? (
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{count}</Text>
          </View>
        ) : null}
      </View>

      {/* Driver section — only the drivers with the offer open have a name and photo to show */}
      {drivers.length === 1 ? (
        <DriverHeroRow driver={drivers[0]!} isDark={isDark} serviceTypeLabel={serviceTypeLabel} />
      ) : drivers.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipScroll}
        >
          {drivers.map((driver, idx) => (
            <DriverChip key={driver.driverId} driver={driver} index={idx} isDark={isDark} />
          ))}
        </ScrollView>
      ) : null}

      {/* Trip details summary */}
      <TripSummary
        pickupAddress={pickupAddress}
        dropoffAddress={dropoffAddress}
        fareDisplay={fareDisplay}
        fareOriginalDisplay={fareOriginalDisplay}
        etaLabel={etaLabel}
        vehicleLabel={vehicleLabel}
        packageLabel={packageLabel}
        recipientName={recipientName}
        isDark={isDark}
        t={t}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    // alignSelf:'stretch' overrides the searching-view parent's
    // `items-center` so the card spans the full width of its parent
    // (minus the 16px horizontal margins). Without it the card sized
    // to its narrowest child (~250px) and the addresses + driver hero
    // row got truncated/cramped on iPhone.
    alignSelf: 'stretch',
    // overflow:'hidden' clips the TripSummary footer to the rounded
    // card border. Was bleeding past the visible bottom and landing
    // visually at the same Y as the Cancel button below — caused the
    // "Tiempo estimado / ~16 min" + "Cancelar viaje · Ns" overlap.
    overflow: 'hidden',
    borderRadius: 18,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginHorizontal: 16,
    marginBottom: 12,
    borderWidth: 1,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  countText: {
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  countBadge: {
    backgroundColor: colors.brand.orange,
    borderRadius: 12,
    minWidth: 26,
    height: 26,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  countBadgeText: {
    color: colors.neutral[950],
    fontSize: 12,
    fontWeight: '700',
  },
  // ── Driver hero (count === 1) ──
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    marginBottom: 4,
  },
  heroName: {
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  heroRatingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FEF3C7',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  heroRatingText: {
    color: colors.warning.DEFAULT,
    fontSize: 11,
    fontWeight: '700',
  },
  heroService: {
    fontSize: 12,
    marginTop: 2,
  },
  // ── Multi-driver chips ──
  chipScroll: {
    paddingBottom: 6,
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 22,
    paddingVertical: 6,
    paddingHorizontal: 10,
    gap: 6,
    borderWidth: 1,
  },
  chipName: {
    fontSize: 13,
    fontWeight: '600',
    maxWidth: 72,
  },
  chipRating: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  chipRatingText: {
    fontSize: 11,
    fontWeight: '600',
  },
  // ── Trip summary block ──
  summary: {
    borderTopWidth: 1,
    marginTop: 10,
    paddingTop: 12,
    gap: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  summaryDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  summaryRowText: {
    fontSize: 13,
    fontWeight: '500',
    flex: 1,
  },
  summaryFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 12,
    rowGap: 8,
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 4,
  },
  // Measure both groups before wrapping. A zero flex basis leaves the
  // fare only the space left over after a long duration label.
  summaryFare: {
    maxWidth: '100%',
  },
  summaryDuration: {
    maxWidth: '100%',
    alignItems: 'flex-end',
  },
  summaryFooterLabel: {
    fontSize: 11,
    fontWeight: '500',
    marginBottom: 2,
  },
  summaryFooterValue: {
    fontSize: 14,
    fontWeight: '700',
  },
  fareValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    columnGap: 6,
  },
  summaryFooterOriginal: {
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
});
