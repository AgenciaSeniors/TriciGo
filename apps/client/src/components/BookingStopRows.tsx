import React from 'react';
import { View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { RIDE_CONFIG } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';

/**
 * The booking's stops in its address card, between the pickup and the
 * destination, and "Agregar parada" right under the destination (TG-87). The
 * stops used to live at the bottom of the vehicle sheet, under every vehicle
 * and the passenger counter, so the card read pickup → destination and the
 * only sign of a stop was its pin on the map.
 *
 * The card is white in both themes, as the pickup and destination rows are.
 */

/** A draft stop: the search adds an empty one and fills it with the pick. */
export interface DraftStop {
  address: string;
  location: GeoPoint | null;
}

/**
 * The stops the rider picked, in visit order, with their index in the draft:
 * the ones the estimate prices and createRide sends (a place and an address).
 */
export function namedStops(waypoints: ReadonlyArray<DraftStop>): Array<{ address: string; draftIndex: number }> {
  return waypoints
    .map((wp, draftIndex) => ({ address: wp.address, location: wp.location, draftIndex }))
    .filter((wp) => wp.location !== null && wp.address.trim().length > 0)
    .map(({ address, draftIndex }) => ({ address, draftIndex }));
}

/**
 * Whether "Agregar parada" needs a new empty slot. A search left without a pick
 * leaves its slot empty; reusing it keeps the draft from filling up with empty
 * slots, which the store counts toward the 3-stop limit.
 */
export function needsNewStopSlot(waypoints: ReadonlyArray<DraftStop>): boolean {
  return !waypoints.some((wp) => !wp.address.trim());
}

/** Whether the rider can add one more stop. */
export function canAddStop(waypoints: ReadonlyArray<DraftStop>): boolean {
  return namedStops(waypoints).length < RIDE_CONFIG.MAX_WAYPOINTS;
}

const divider = <View style={{ height: 1, backgroundColor: colors.neutral[100], marginHorizontal: 12 }} />;

/** One row per stop, each followed by the card's divider. */
export function BookingStopRows({
  waypoints,
  onRemove,
}: {
  waypoints: ReadonlyArray<DraftStop>;
  /** The stop's index in the draft. */
  onRemove: (draftIndex: number) => void;
}) {
  const { t } = useTranslation('rider');
  return (
    <>
      {namedStops(waypoints).map((stop, i) => {
        const label = t('ride.stop_n', { n: i + 1, defaultValue: `Parada ${i + 1}` });
        return (
          <React.Fragment key={`${stop.draftIndex}-${stop.address}`}>
            <View
              testID={`booking-stop-${i + 1}`}
              style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 12, minHeight: 44 }}
            >
              <View
                accessible
                accessibilityLabel={`${label}: ${stop.address}`}
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 10 }}
              >
                {/* Numbered, like the stop's pin on the map: the destination keeps the plain dot. */}
                <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: colors.brand.orange, alignItems: 'center', justifyContent: 'center', marginLeft: -4, marginRight: 6 }}>
                  <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700', lineHeight: 13 }}>{i + 1}</Text>
                </View>
                <Text variant="body" numberOfLines={1} style={{ flex: 1, color: colors.neutral[900] }}>
                  {stop.address}
                </Text>
              </View>
              <Pressable
                onPress={() => onRemove(stop.draftIndex)}
                accessibilityRole="button"
                accessibilityLabel={t('ride.remove_stop_n', { n: i + 1, defaultValue: `Quitar parada ${i + 1}` })}
                hitSlop={4}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={18} color={colors.neutral[500]} />
              </Pressable>
            </View>
            {divider}
          </React.Fragment>
        );
      })}
    </>
  );
}

/** "Agregar parada" under the destination, the "+" on the same line as the words. */
export function AddStopRow({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('rider');
  return (
    <>
      {divider}
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={t('ride.add_stop', { defaultValue: 'Agregar parada' })}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          minHeight: 44,
          backgroundColor: pressed ? '#FFF5F0' : undefined,
        })}
      >
        <Ionicons name="add" size={16} color={colors.brand.orange} style={{ marginLeft: -3, marginRight: 7 }} />
        <Text variant="bodySmall" style={{ color: colors.brand.orange, fontWeight: '600' }}>
          {t('ride.add_stop', { defaultValue: 'Agregar parada' })}
        </Text>
      </Pressable>
    </>
  );
}

/**
 * What the stops add to the fare (TG-87), as the estimate carries it: the
 * detour surcharge the server adds when it inserts the stops, from the same
 * formula (00633, preview_stops_surcharge). It is part of the fare shown, not
 * on top of it. Nothing without a surcharge or without stops in the draft.
 */
export function stopsFareShareCup(
  estimate: { stops_surcharge_cup?: number } | null | undefined,
  waypoints: ReadonlyArray<DraftStop>,
): number | null {
  const cup = estimate?.stops_surcharge_cup ?? 0;
  if (!(cup > 0) || namedStops(waypoints).length === 0) return null;
  return cup;
}

export function StopsFareLine({
  estimate,
  waypoints,
  format,
}: {
  estimate: { stops_surcharge_cup?: number } | null | undefined;
  waypoints: ReadonlyArray<DraftStop>;
  /** The screen's fare format (CUP, or TRC when paying with TriciCoin). */
  format: (cup: number) => string;
}) {
  const { t } = useTranslation('rider');
  const cup = stopsFareShareCup(estimate, waypoints);
  if (cup == null) return null;
  return (
    <Text variant="caption" color="secondary" testID="booking-stops-fare" style={{ marginTop: 4 }}>
      {t('ride.fare_stops_line', {
        count: namedStops(waypoints).length,
        amount: format(cup),
        defaultValue: 'Incluye las paradas: +{{amount}}',
      })}
    </Text>
  );
}
