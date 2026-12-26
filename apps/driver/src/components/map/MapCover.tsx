// ============================================================
// What the driver sees while there is no map (TG-8).
//
// It used to be a made-up grid with "LA HABANA" written on it: streets that do not exist,
// for as long as the signal took. Now it is only what is true without signal: the route
// that is already on the phone, the driver's position on it if there is one, why the map is
// missing and what to do about it.
// ============================================================

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { Text } from '@tricigo/ui/Text';
import { StopMarker, type StopStatus } from '@tricigo/ui';
import { useTranslation } from '@tricigo/i18n';
import { MAP_THEME, VEHICLE_MARKER_LENGTH, type GeoPoint, type MapThemeName } from '@tricigo/utils';
import { DropoffPin, PickupMarker, VehicleMarker } from './MapMarkers';
import { DROPOFF_PIN, routeLayers, vehicleIcon } from './mapLayers';
import type { CameraPadding } from './mapCamera';
import { pointAlong, type MeasuredRoute } from './routeGeometry';

export type MapCoverState =
  | 'loading'
  /** The phone has no internet. */
  | 'offline'
  /** There is internet and the map does not come. */
  | 'failed'
  /** This phone or this build cannot draw maps. */
  | 'unavailable';

export interface MapStop {
  /** Its number, from 1. */
  index: number;
  status: StopStatus;
  at: GeoPoint;
}

/** What the map would show, all of it already on the phone. */
export interface MapPicture {
  route: MeasuredRoute | null;
  drivenM: number;
  pickup: GeoPoint | null;
  dropoff: GeoPoint | null;
  stops: MapStop[];
  vehicle: { coordinate: GeoPoint; heading: number | null } | null;
  vehicleType: string | null | undefined;
}

interface MapCoverProps {
  theme: MapThemeName;
  state: MapCoverState;
  place: 'home' | 'trip' | 'page';
  /** The confirmed step of the trip: it stays in view while the map does not (TG-108). */
  step?: string;
  /** What the header and the sheet cover. */
  insets: CameraPadding;
  /** Whether the driver has a position. Without one nothing here is live. */
  located: boolean;
  picture: MapPicture;
  onRetry?: () => void;
}

export function MapCover({ theme, state, place, step, insets, located, picture, onRetry }: MapCoverProps) {
  const { t } = useTranslation('driver');
  const { width: windowWidth } = useWindowDimensions();
  const [area, setArea] = React.useState<{ width: number; height: number } | null>(null);
  const { land, label, labelStrong } = MAP_THEME[theme].base;
  const loading = state === 'loading';
  const page = place === 'page';
  // In the card of a page there is no room for the drawing and the wheel: the wheel goes alone, in
  // the middle, and the drawing comes with the reason when the map does not.
  const waiting = page && loading;
  const title = {
    loading: t('map.preparing'),
    offline: t('map.no_signal'),
    failed: t('map.not_loading'),
    unavailable: t('common.map_unavailable'),
  }[state];
  const body = coverBody();

  function coverBody(): string | null {
    if (loading || page) return null;
    if (place === 'home') return state === 'offline' ? t('map.no_signal_home') : t('map.not_loading_body');
    if (!located) return state === 'offline' ? t('map.no_signal_no_gps') : t('map.no_gps');
    if (state !== 'offline') return picture.route ? t('map.not_loading_line') : null;
    return picture.route ? t('map.no_signal_line') : t('map.no_signal_position');
  }

  return (
    <View
      testID={place === 'trip' ? 'trip-map-loading' : 'map-cover'}
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFillObject, { backgroundColor: land }]}
    >
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: page ? 0 : insets.paddingTop,
          bottom: page ? 0 : insets.paddingBottom,
          left: page ? 0 : 20,
          // On the home, clear of the column of round buttons.
          right: { home: 76, trip: 20, page: 0 }[place],
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
      >
        {step ? <Text variant="h4" style={{ color: labelStrong }} accessibilityLiveRegion="polite">{step}</Text> : null}
        {place !== 'home' && !waiting && (
          <View
            testID="map-sketch"
            // Not seen until it has its size: it would jump to it.
            style={{ flex: 1, alignSelf: 'stretch', opacity: area ? 1 : 0 }}
            onLayout={(event) => setArea(event.nativeEvent.layout)}
          >
            <RouteSketch theme={theme} picture={picture} width={area?.width ?? windowWidth - 40} height={area?.height ?? 160} />
          </View>
        )}
        <View
          style={{
            flexDirection: page ? 'row' : 'column',
            alignItems: 'center',
            justifyContent: 'center',
            alignSelf: 'stretch',
            gap: page ? 12 : 4,
            paddingHorizontal: page ? 16 : 0,
          }}
        >
          {loading && <ActivityIndicator testID="trip-map-spinner" size={page ? 'small' : 'large'} color={label} />}
          <Text
            variant={loading ? 'bodySmall' : 'body'}
            accessibilityLiveRegion="polite"
            style={{
              color: loading ? label : labelStrong,
              fontWeight: loading ? '400' : '700',
              textAlign: page && !waiting ? 'left' : 'center',
              flex: page && !waiting ? 1 : undefined,
              // Large letters go to a second line and leave the wheel whole.
              flexShrink: 1,
            }}
          >
            {title}
          </Text>
          {body ? <Text variant="bodySmall" style={{ color: label, textAlign: 'center' }}>{body}</Text> : null}
          {onRetry && (state === 'offline' || state === 'failed') ? (
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              android_ripple={{ color: label }}
              style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', marginVertical: 8, paddingHorizontal: 20, borderRadius: 22, borderWidth: 1.5, borderColor: label, overflow: 'hidden' }}
            >
              <Text variant="bodySmall" style={{ color: labelStrong, fontWeight: '700', textAlign: 'center' }}>{t('common.retry')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** Air around the drawing: the pin stands over its point and the vehicle's halo is 34 wide. */
const AIR = { top: 52, side: 36, bottom: 36 };
/** Close up, one metre is at most one point: two places side by side are not a journey. */
const CLOSEST = 1;

/** The route on nothing, drawn like on the map. North is up. */
function RouteSketch({ theme, picture, width, height }: { theme: MapThemeName; picture: MapPicture; width: number; height: number }) {
  const { route, drivenM, pickup, dropoff, stops, vehicleType } = picture;
  const vehicle = picture.vehicle?.coordinate ?? null;
  // North is up here, so the heading is the angle. A dot while the type is not known, as on the map.
  const drawing = vehicle && vehicleIcon(vehicleType, VEHICLE_MARKER_LENGTH.trip, picture.vehicle?.heading ?? 0);
  const { self, halo } = MAP_THEME[theme];
  const line = route ? [pointAlong(route, drivenM), ...route.points.filter((_, i) => route.atM[i]! > drivenM)] : [];
  const places = [...line, ...stops.map((stop) => stop.at), pickup, dropoff, vehicle].filter((place): place is GeoPoint => place !== null);
  if (places.length < 2 || width <= 0 || height <= 0) return null;

  const lats = places.map((place) => place.latitude);
  const lngs = places.map((place) => place.longitude);
  const middle = { latitude: (Math.min(...lats) + Math.max(...lats)) / 2, longitude: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  const metresPerLng = 111_195 * Math.cos((middle.latitude * Math.PI) / 180);
  const wideM = (Math.max(...lngs) - Math.min(...lngs)) * metresPerLng;
  const tallM = (Math.max(...lats) - Math.min(...lats)) * 111_195;
  const scale = Math.min(
    CLOSEST,
    Math.max(1, width - 2 * AIR.side) / Math.max(1, wideM),
    Math.max(1, height - AIR.top - AIR.bottom) / Math.max(1, tallM),
  );
  const at = (place: GeoPoint) => ({
    x: width / 2 + (place.longitude - middle.longitude) * metresPerLng * scale,
    y: (height + AIR.top - AIR.bottom) / 2 - (place.latitude - middle.latitude) * 111_195 * scale,
  });
  const points = line.map(at).map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const strokes = route ? routeLayers(theme, route.kind, 'a', 0).filter((layer) => layer.paint['line-opacity'] === 1) : [];
  const box = (place: GeoPoint, w: number, h: number, anchorY = 0.5) => ({
    position: 'absolute' as const,
    left: at(place).x - w / 2,
    top: at(place).y - h * anchorY,
  });

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height}>
        {strokes.map(({ id, paint, layout }) => {
          const strokeWidth = paint['line-width'] as number;
          const dash = paint['line-dasharray'] as number[] | undefined;
          return (
            <Polyline
              key={id}
              points={points}
              fill="none"
              stroke={paint['line-color'] as string}
              strokeWidth={strokeWidth}
              strokeLinejoin="round"
              strokeLinecap={layout?.['line-cap'] as 'round' | 'butt'}
              strokeDasharray={dash?.map((length) => length * strokeWidth)}
            />
          );
        })}
        {vehicle && (
          <>
            <Circle cx={at(vehicle).x} cy={at(vehicle).y} r={34} fill={halo.color} fillOpacity={halo.opacity} />
            {!drawing && <Circle cx={at(vehicle).x} cy={at(vehicle).y} r={10} fill={self.fill} stroke={self.ring} strokeWidth={3} />}
          </>
        )}
      </Svg>
      {stops.map((stop) => (
        <View key={stop.index} style={box(stop.at, 28, 28)}><StopMarker index={stop.index} status={stop.status} size={28} mode={theme} /></View>
      ))}
      {dropoff && (
        <View style={box(dropoff, DROPOFF_PIN.width, DROPOFF_PIN.height, 1 - DROPOFF_PIN.underTip / DROPOFF_PIN.height)}>
          <DropoffPin />
        </View>
      )}
      {pickup && <View style={box(pickup, 39, 39)}><PickupMarker theme={theme} /></View>}
      {vehicle && drawing && (
        <View style={box(vehicle, VEHICLE_MARKER_LENGTH.trip, VEHICLE_MARKER_LENGTH.trip)}><VehicleMarker {...drawing} /></View>
      )}
    </View>
  );
}
