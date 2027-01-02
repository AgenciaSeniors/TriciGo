import React, { useState, useCallback, useRef, useEffect } from 'react';
import { AccessibilityInfo, Dimensions, View, Pressable, Animated, ActivityIndicator, StatusBar } from 'react-native';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { Text } from '@tricigo/ui/Text';
import { Button, buttonDisabledColors } from '@tricigo/ui/Button';
import { SKELETON_OPACITY } from '@tricigo/ui/Skeleton';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { reverseGeocode, reverseGeocodeStructured, haversineDistance, findNearestPreset, MAP_PICKUP_SIZE, POI_LAYER_ID, poiNameFromFeature, triggerHaptic, triggerSelection, pinConfidence, pickerZoomFor, MIN_PICK_ZOOM, mapLabelLocale, mapboxOrnaments, usablePosition } from '@tricigo/utils';
import { DropoffPin, MAP_PIN_IMAGES, PickupPin, PinLayers, selfPuck } from './map/mapPins';
import { MapBase, MapFloors, MapVeil, useMapStyle } from './map/mapStyle';
import { PlacesLayer } from './PlacesLayer';
import type { GeoPoint, MapThemeTokens, StructuredAddress } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { colors, cubanDark, darkColors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import { DEMO_MODE, getMapFallbackCoordLngLat, getMapFallbackLatLng, getMapFallbackZoom } from '@/config/demo';
import { getMapboxGL, ensureMapboxToken } from '@/lib/mapbox';
import { DROP_SIZE } from '@/lib/dropShape';
import { isFinitePoint } from '@/lib/mapGeometry';
import { useTwoStageUserCenter } from '@/lib/userLocation';
import { useLocateMe } from '@/hooks/useLocateMe';
import { useMapRest } from '@/hooks/useMapRest';
import { useAndroidBack } from '@/hooks/useAndroidBack';

// Token before any MapView mounts — see the note in lib/mapbox.ts.
ensureMapboxToken();

/** Without a position: the whole island, never a city that may not be theirs (TG-33). */
const FALLBACK_CENTER: [number, number] = getMapFallbackCoordLngLat();
/** «Confirmar» with its words on one line. */
const CONFIRM_BUTTON_HEIGHT = 56;

interface ConfirmLocationScreenProps {
  mode: 'pickup' | 'dropoff';
  initialLocation?: GeoPoint | null;
  /** 00537 pin confirmation: the address text the user picked in search.
   *  When the pin is confirmed without moving (< ~20 m from
   *  initialLocation), this richer label is kept instead of replacing it
   *  with the reverse geocode of the same spot. */
  initialAddress?: string | null;
  /** 00537: render the "¿El destino es aquí? Ajústalo si no" caption —
   *  used when the screen opens to CONFIRM a geocoded search result
   *  (incident b428022b) rather than to pick a point from scratch. */
  confirmPrompt?: boolean;
  /** The point being confirmed came from a ZONE search result (neighbourhood
   *  / municipality centroid, see `isZoneLevelResult`): the caption asks to
   *  move the pin to the exact spot instead of "¿El destino es aquí?".
   *  'old_pickup' (TG-355): "Solicitar" opened this on a pickup the app wrote
   *  from an old GPS reading. */
  confirmHint?: 'zone' | 'old_pickup' | null;
  /** Opened to adjust/confirm an EXISTING point: open close (zoom 17) so the
   *  street under the tip is readable. From scratch the picker opens wider. */
  seeded?: boolean;
  /** The other end of the trip, drawn static for orientation while picking. */
  counterpart?: { location: GeoPoint; mode: 'pickup' | 'dropoff' } | null;
  /** The space of the clock, when something above the picker already takes it. */
  topInset?: number;
  onConfirm: (address: string, location: GeoPoint) => void;
  onClose: () => void;
}

/**
 * Split a structured reverse-geocode result into the two display lines:
 * line1 = POI name (bold, only when a POI is within a few meters), line2 = the
 * street/locality address. Null result → line2 says there is no address
 * ("Punto en el mapa") so the bar is never blank (Bug 2b), and `unresolved`
 * keeps that text out of the confirmed address. TG-105: it used to show the
 * raw coordinate. `area`: a municipality or a province, without a street: true of a whole town.
 * Pure so it's trivially testable.
 */
export function toDisplay(
  s: StructuredAddress | null,
  noAddress: string,
): { line1?: string; line2: string; unresolved?: boolean; area?: true } {
  if (!s) return { line2: noAddress, unresolved: true };
  const line2 = [s.street, s.municipality, s.province].filter(Boolean).join(', ');
  return line2 ? { line1: s.poiName, line2, ...(!s.street && { area: true as const }) } : { line1: s.poiName, line2: noAddress, unresolved: true };
}

/** A street or a place, not «Punto en el mapa» nor «Plaza, La Habana»: something to know where the pin is. */
const isReference = (display: ReturnType<typeof toDisplay> | null) =>
  !!display && (!!display.line1 || (!display.unresolved && !display.area));

/** How long "Confirmar" waits for a map that goes on moving. */
const MAP_PATIENCE_MS = 3_000;
/** And how long the map has to say where it is, once asked. */
const MAP_ANSWER_MS = 1_500;

/** The pin did not move: less than this is the rounding of the map. */
const STILL_M = 2;
/** Closer than this, two points are the same place: what is seen and written of one is of the other. */
const SAME_PLACE_M = 20;
const isSamePlace = (a: GeoPoint | null, b: GeoPoint) => !!a && haversineDistance(a, b) < SAME_PLACE_M;

const NO_STOPS: never[] = [];
const NO_OFFSETS = {};

/** The pickup of every other map, on a needle: this one has to point. */
const NEEDLE = { width: 3, height: 14 } as const;

/** Where the pin is drawn, from its tip. */
function pinBox(isPickup: boolean) {
  const size = isPickup ? { width: MAP_PICKUP_SIZE.disc, height: MAP_PICKUP_SIZE.disc + NEEDLE.height } : DROP_SIZE;
  return { ...size, left: -size.width / 2, top: -size.height };
}

function PickupOnNeedle({ tokens }: { tokens: MapThemeTokens }) {
  return (
    <>
      <View
        style={{
          position: 'absolute', left: (MAP_PICKUP_SIZE.disc - NEEDLE.width) / 2, bottom: 0, width: NEEDLE.width, height: NEEDLE.height + 2,
          borderBottomLeftRadius: 2, borderBottomRightRadius: 2, backgroundColor: tokens.pickup.disc,
        }}
      />
      <PickupPin tokens={tokens} />
    </>
  );
}

/** A [longitude, latitude] pair from the map, as a point; null when it is not one. */
function mapPoint(value: unknown): GeoPoint | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const point = { latitude: value[1], longitude: value[0] };
  return isFinitePoint(point) ? point : null;
}

export function ConfirmLocationScreen({
  mode,
  initialLocation,
  initialAddress,
  confirmPrompt,
  confirmHint,
  seeded,
  counterpart,
  topInset,
  onConfirm,
  onClose,
}: ConfirmLocationScreenProps) {
  ensureMapboxToken();
  const MapboxGL = getMapboxGL();
  const { t, i18n } = useTranslation('rider');
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const insets = useSafeAreaInsets();
  const clock = topInset ?? insets.top;
  // The picker is drawn in place of the screen that opened it, so Android back
  // would skip it: it does what its arrow does instead.
  useAndroidBack(() => {
    onClose();
    return true;
  });
  // Two-line address display: line1 = POI name (when one sits within a few
  // meters), line2 = the street/locality address. line1 omitted → single line.
  const [display, setDisplay] = useState<{ line1?: string; line2: string; unresolved?: boolean } | null>(null);
  // Which reverse-geocode layer produced `display`. Drives the confidence
  // caption: a pin with no street within 200 m used to render
  // "Cerro, La Habana" exactly like a real address — 13 % of prod dropoffs.
  const [source, setSource] = useState<StructuredAddress['source'] | null>(null);
  const given = usablePosition(initialLocation?.latitude, initialLocation?.longitude);
  const centerRef = useRef<GeoPoint>(given ?? getMapFallbackLatLng());
  // Whether `centerRef` is the point under the pin: from the start when the map opens on a given one,
  // and if not, once the map says where its middle is. Until then it is only a guess.
  const placedRef = useRef(given !== null);
  // Counts the camera moves: an answer of getCenter asked before the last one is not about the point under the pin.
  const cameraMoveRef = useRef(0);
  /** How many times a finger landed on the map. */
  const touchesRef = useRef(0);
  /** Where the pin was when the map last stopped: stopping somewhere else is felt. */
  const stoppedAtRef = useRef<GeoPoint>(centerRef.current);
  /** The last address that was written, with the point it is of: one is never read without the other. */
  const writtenRef = useRef<{ of: GeoPoint; display: ReturnType<typeof toDisplay> } | null>(null);
  const [isGeocoding, setIsGeocoding] = useState(false);
  // Opened on the whole island, or taken that far by the rider: the pin covers several blocks, and nobody is
  // picked up there (TG-33).
  const [tooFar, setTooFar] = useState(!given && !DEMO_MODE);
  /** The same, as the camera says it now: a confirmation that is waiting reads this one, not the one of its tap. */
  const tooFarRef = useRef(tooFar);
  const seenFrom = useCallback((far: boolean) => {
    tooFarRef.current = far;
    setTooFar(far);
  }, []);
  // Confirm button is decoupled from geocoding — see handleConfirm.
  const [confirming, setConfirming] = useState(false);
  // As tall as it really is: a long label, or large letters, take two lines, and the logo goes above.
  const [confirmBarHeight, setConfirmBarHeight] = useState(CONFIRM_BUTTON_HEIGHT);
  const confirmingRef = useRef(false);
  // Same gate as RideMapView: a layer mounted before the style is loaded loses its paint.
  const map = useMapStyle();
  /** What the map says is of one load of it: an answer or an event of the one before says nothing of what is on screen. */
  const { load } = map;
  const [unveiledLoad, setUnveiledLoad] = useState<number | null>(null);
  const seen = unveiledLoad === load;
  const shownRef = useRef({ load, ready: false, seen: false });
  shownRef.current = { load, ready: map.ready, seen };
  /** The view did not change since: neither the load of the map nor where the camera is. */
  const viewNow = useCallback(() => {
    const seenLoad = shownRef.current.load;
    const move = cameraMoveRef.current;
    return () => seenLoad === shownRef.current.load && move === cameraMoveRef.current;
  }, []);
  /** The map said it was idle where the pin is now: whatever streets it has are drawn. */
  const [hasSettled, setHasSettled] = useState(false);
  /** Where that was, and the point whose address or place is known. "Confirmar" of an old pickup needs one of the two there. */
  const streetsAtRef = useRef<GeoPoint | null>(null);
  const knownAtRef = useRef<GeoPoint | null>(null);
  useEffect(() => {
    streetsAtRef.current = null;
    setHasSettled(false);
  }, [load]);
  const rest = useMapRest();
  const reducedMotion = useReducedMotion();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mapRef = useRef<any>(null);
  const cameraRef = useRef<any>(null);
  // Pin sits at the visual centre of the map; its pixel position is needed
  // to ask the map which rendered place (if any) the pin is standing on.
  const mapLayoutRef = useRef<{ w: number; h: number } | null>(null);

  // "Solicitar" would open this again and again: who has no map is told the other way.
  const confirmNeedsMap = confirmHint === 'old_pickup' ? t('ride.old_pickup_no_map') : t('ride.confirm_needs_map');
  // The map took the place of the booking at the tap on "Solicitar": who does not see it is told why.
  const oldPickupPrompt = t('ride.old_pickup_prompt', { defaultValue: 'Puede que ya no estés aquí: confirma el punto de recogida' });
  useEffect(() => {
    if (confirmHint === 'old_pickup') AccessibilityInfo.announceForAccessibility(MapboxGL ? oldPickupPrompt : confirmNeedsMap);
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Shimmer animation for address bar
  const shimmerAnim = useRef(new Animated.Value(0)).current;
  const still = useMotionLevel() === 'basic';
  useEffect(() => {
    if (!isGeocoding || still) return;
    const anim = Motion.loop(
      Animated.sequence([
        Motion.timing(shimmerAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Motion.timing(shimmerAnim, { toValue: 0, duration: 800, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [isGeocoding, still, shimmerAnim]);

  const shimmerOpacity = shimmerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [SKELETON_OPACITY.max, SKELETON_OPACITY.min],
  });

  // Pin "lift": rises while the map moves under it and drops when it settles,
  // so the gesture reads as picking the pin up rather than sliding a map.
  // onCameraChanged fires per frame — the ref keeps it to one animation per
  // gesture.
  const liftAnim = useRef(new Animated.Value(0)).current;
  const liftedRef = useRef(false);
  const setLifted = useCallback((lifted: boolean) => {
    if (liftedRef.current === lifted || (lifted && still)) return;
    liftedRef.current = lifted;
    Motion.timing(liftAnim, { toValue: lifted ? 1 : 0, duration: 120, useNativeDriver: true }).start();
  }, [liftAnim, still]);
  const pinLift = liftAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -10] });
  const shadowScale = liftAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] });
  const shadowOpacity = liftAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0.5] });

  // Reverse geocode the center point
  const mountedRef = useRef(true);
  useEffect(() => { return () => { mountedRef.current = false; }; }, []);

  /** The last point asked about. The answer to another one is late: the pin is not there any more. */
  const askedRef = useRef(0);
  const askedAtRef = useRef<GeoPoint | null>(null);
  const geocodeCenter = useCallback((lat: number, lng: number) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    askedAtRef.current = { latitude: lat, longitude: lng };
    const asked = ++askedRef.current;
    const wanted = () => mountedRef.current && askedRef.current === asked;
    debounceRef.current = setTimeout(async () => {
      if (!wanted()) return;
      setIsGeocoding(true);
      setDisplay(null); // Show shimmer
      setSource(null);

      // The name the rider can SEE wins. The map draws places from the
      // Mapbox tiles; the reverse-geocode POI comes from cuba_pois — two
      // different datasets. Standing the pin on a place the map itself is
      // labeling while the address bar names some other (possibly defunct)
      // venue from the DB reads as a bug, and the user reported it as one.
      let visiblePoi: string | null = null;
      try {
        const lay = mapLayoutRef.current;
        if (lay) {
          const half = 28;
          const hits = await mapRef.current?.queryRenderedFeaturesInRect(
            [lay.h / 2 - half, lay.w / 2 - half, lay.h / 2 + half, lay.w / 2 + half],
            undefined,
            [POI_LAYER_ID],
          );
          let bestD = Infinity;
          for (const f of hits?.features ?? []) {
            const c = (f?.geometry as { coordinates?: number[] } | undefined)?.coordinates;
            const name = poiNameFromFeature(f);
            const cLng = c?.[0];
            const cLat = c?.[1];
            if (!name || typeof cLng !== 'number' || typeof cLat !== 'number' || !Number.isFinite(cLng) || !Number.isFinite(cLat)) continue;
            const d = haversineDistance({ latitude: lat, longitude: lng }, { latitude: cLat, longitude: cLng });
            if (d <= 25 && d < bestD) { bestD = d; visiblePoi = name; }
          }
        }
      } catch { /* no visible place is a normal outcome */ }

      // Retry up to 3 times
      let result: StructuredAddress | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (!wanted()) break;
        if (attempt > 0) await new Promise(r => setTimeout(r, 1000));
        try {
          result = await reverseGeocodeStructured(lat, lng);
          if (result) break;
        } catch { /* continue to next attempt */ }
      }

      if (wanted()) {
        {
          const d = toDisplay(result, t('common:location.no_address', { defaultValue: 'Punto en el mapa' }));
          if (visiblePoi) d.line1 = visiblePoi;
          const of = { latitude: lat, longitude: lng };
          writtenRef.current = { of, display: d };
          knownAtRef.current = isReference(d) ? of : null;
          setDisplay(d);
          setSource(result?.source ?? null);
        }
        setIsGeocoding(false);
      }
    }, 300);
  }, [t]);

  // Geocode initial location on mount
  useEffect(() => {
    if (initialLocation) {
      geocodeCenter(initialLocation.latitude, initialLocation.longitude);
    }
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  /**
   * The point under the pin, asked to the map. If it does not say, the last one it said since the camera
   * last moved, or null. An answer asked before a camera move, or to a map that is not the one on screen,
   * is about another point, and is dropped (cross-review of #2074, rider-map-v5 B2).
   */
  const askCenter = useCallback(async (): Promise<GeoPoint | null> => {
    const sameView = viewNow();
    const askedLoad = shownRef.current.load;
    try {
      const point = mapPoint(await Promise.race([
        mapRef.current?.getCenter?.(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), MAP_ANSWER_MS)),
      ]));
      if (point && sameView()) {
        centerRef.current = point;
        placedRef.current = true;
      }
    } catch { /* the last one it said */ }
    return placedRef.current && shownRef.current.load === askedLoad ? centerRef.current : null;
  }, [viewNow]);

  /**
   * The pin of an old pickup goes somewhere else: the streets that were drawn and the address that is written are of
   * the place before, and nobody judges the new one by them (Codex, fifth review). Its address is asked for here
   * too: on a slow network the map stops long before it says it is idle.
   */
  const leavePlace = (point: GeoPoint) => {
    if (confirmHint !== 'old_pickup') return;
    if (streetsAtRef.current && !isSamePlace(streetsAtRef.current, point)) {
      streetsAtRef.current = null;
      setHasSettled(false);
    }
    if (askedAtRef.current && !isSamePlace(askedAtRef.current, point)) {
      knownAtRef.current = null;
      setDisplay(null);
      setSource(null);
      setIsGeocoding(true);
      geocodeCenter(point.latitude, point.longitude);
    }
  };

  // Geocode when map stops moving — get center from MapView ref
  const handleMapIdle = useCallback(async (state?: { properties?: { center?: unknown } }) => {
    setLifted(false);
    const sameView = viewNow();
    // Before its style is here, the streets it speaks of are the ones of the map before (Codex, sixth review).
    const { ready } = shownRef.current;
    const idleAt = mapPoint(state?.properties?.center);
    const previous = stoppedAtRef.current;
    const { latitude, longitude } = await askCenter() ?? centerRef.current;
    stoppedAtRef.current = { latitude, longitude };
    // One that comes when the pin has left, or when the map was loaded again, is of what was there: the next one says it.
    if (ready && sameView() && (!idleAt || isSamePlace(idleAt, stoppedAtRef.current))) {
      streetsAtRef.current = stoppedAtRef.current;
      setHasSettled(true);
    }
    // Only when the pin actually landed somewhere else. A map that
    // settles a metre after the finger lifts should stay silent.
    if (haversineDistance(previous, { latitude, longitude }) > 15) void triggerSelection();
    geocodeCenter(latitude, longitude);
  }, [askCenter, geocodeCenter, setLifted, viewNow]);

  // "Center on my location" FAB. Flies the camera to the user's current
  // position; the existing onMapIdle → getCenter() → geocode path then moves
  // the center pin and refreshes the address bar, exactly like dragging the
  // map. We don't touch centerRef here — the camera move drives everything.
  const { locate: handleGoToMyLocation, isLocating } = useLocateMe(
    useCallback((lng: number, lat: number) => {
      // The point under the pin is being sent: it is not taken somewhere else now.
      if (confirmingRef.current) return;
      const animationDuration = reducedMotion ? 0 : 600;
      rest.sent(animationDuration);
      cameraRef.current?.setCamera({
        centerCoordinate: [lng, lat],
        zoomLevel: 16,
        animationDuration,
        animationMode: reducedMotion ? 'none' : 'flyTo',
      });
    }, [reducedMotion, rest]),
    useCallback(() => touchesRef.current, []),
  );

  // Nobody confirms a point they cannot see: without the map there is no pin, and what was sent was
  // the point the screen started with (the Capitolio, for who had none).
  const noMap = map.failed && !map.ready;
  // "Solicitar" opened this on a point the app wrote, with "Confirmar" where the finger was tapping
  // (TG-355). It is not an answer until there is something to judge by: the map uncovered, with its
  // streets or, when they do not come, with the address or the place written above.
  const canJudge = confirmHint !== 'old_pickup' || (seen && (hasSettled || isReference(display)));
  const canConfirm = map.ready && canJudge && !tooFar;
  // The answer came and it is no address, on a map without streets: until they come, the other way is said.
  const blind = map.ready && !canJudge && seen && !!display;

  /**
   * The point where the map stopped, or null when it did not stop in time, or did not say where. The end
   * of the wait is not a stop: what is under the pin then is a point on the way (Codex, TG-355). The map
   * can also move again while it answers, and that answer is not where it stopped either.
   */
  const askRestingCenter = async (): Promise<GeoPoint | null> => {
    const giveUpAt = performance.now() + MAP_PATIENCE_MS;
    let center: GeoPoint | null = null;
    let resting = false;
    while (!resting && await rest.stopped(giveUpAt - performance.now())) {
      center = await askCenter();
      resting = rest.isStill();
    }
    if (resting && center) return center;
    if (mountedRef.current) Toast.show({ type: 'info', text1: t(resting ? 'ride.map_no_answer' : 'ride.map_still_moving') });
    return null;
  };

  /**
   * What is sent is what is on screen when it is sent: the map of the tap, drawn, with the pin at rest on that
   * point (a camera that only passes over it is on its way somewhere else), close enough to choose it (TG-33) and, for an old pickup, something to judge it by. The waits of a confirmation give all of it time to
   * change, so it is looked at again right before sending (Codex, seventh review).
   */
  const isOnScreen = (center: GeoPoint) => {
    const shown = shownRef.current;
    if (shown.load !== load || !shown.ready || !placedRef.current || tooFarRef.current || !rest.isStill()
      || haversineDistance(centerRef.current, center) > STILL_M) return false;
    return confirmHint !== 'old_pickup'
      || (shown.seen && (isSamePlace(streetsAtRef.current, center) || isSamePlace(knownAtRef.current, center)));
  };

  // The confirm button used to be gated on `disabled={isGeocoding ||
  // !address}`, forcing the user to wait out the reverse-geocode (up to
  // 3 retries) before the screen advanced — "avanza pero se demora".
  // Confirming only needs the COORDINATE, asked to the map once it stops moving
  // (TG-355), not once it says it is idle: that is when its tiles are down, and on
  // a slow network the pin had moved long before. We geocode the exact center here, raced against a 3s
  // cap; reverseGeocode is cached
  // (~55m cells) so when the address bar already resolved this spot it's
  // an instant cache hit. The tap is acknowledged immediately (spinner).
  const handleConfirm = async () => {
    // A ref, not the state: two taps in one frame both read the old state, and confirmed twice.
    if (!canConfirm || confirmingRef.current) return;
    confirmingRef.current = true;
    let confirmed = false;
    setConfirming(true);
    void triggerHaptic('light');
    // Every exit path clears the spinner. The parent usually unmounts this
    // screen right after onConfirm, but when it doesn't (or onConfirm
    // throws) the button used to stay stuck spinning forever.
    try {
      const center = await askRestingCenter();
      if (!center || !mountedRef.current) return;
      const isStillThere = () => {
        const there = isOnScreen(center);
        if (!there) Toast.show({ type: 'info', text1: t(tooFarRef.current ? 'ride.map_come_closer' : 'ride.map_still_moving') });
        return there;
      };
      const send = (address: string) => {
        if (!isStillThere()) return;
        onConfirm(address, center);
        confirmed = true;
      };
      if (!isStillThere()) return;
      // 00537 pin confirmation: confirming without moving the pin keeps the
      // address the user PICKED in search ("Calle 3ra e/ 4 y 2, Vedado") —
      // richer than the reverse geocode of the exact same coordinate. Moving
      // the pin means the label no longer applies → reverse geocode as usual.
      if (
        initialAddress &&
        initialLocation &&
        haversineDistance(center, initialLocation) < 20
      ) {
        send(initialAddress);
        return;
      }
      // A fresh string geocode is preferred. reverseGeocode shares the structured cache,
      // so when the bar already resolved this spot it's an instant cache hit.
      let finalAddress: string | null = null;
      try {
        const fresh = await Promise.race([
          reverseGeocode(center.latitude, center.longitude),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
        ]);
        if (fresh) finalAddress = fresh;
      } catch { /* keep current display / fallback */ }
      // User may have tapped back while the geocode was in flight.
      if (!mountedRef.current) return;
      // Without it, what is written on screen (joined back to one string) if it is the address of this point.
      const written = writtenRef.current;
      if (!finalAddress && written && isSamePlace(written.of, center)) {
        const { line1, line2, unresolved } = written.display;
        finalAddress = [line1, unresolved ? undefined : line2].filter(Boolean).join(', ') || null;
      }
      // Incident cd09ba9f: on slow networks the geocode misses the 3 s cap and
      // the old fallback ('Ubicación seleccionada en el mapa') reached the
      // driver's offer card, which is useless for deciding. The label must
      // always SAY something: nearest local preset ("Cerca de Vedado" — pure
      // local math, no network) before falling back to raw coordinates. Both
      // fallback forms are sentinels the server-side backstop (00539) upgrades
      // with real intersection data at ride creation.
      const coordsRe = /^\s*-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+\s*$/;
      if (!finalAddress || coordsRe.test(finalAddress)) {
        const preset = findNearestPreset(center, 5000);
        finalAddress = preset
          ? `Cerca de ${preset.label}`
          : `${center.latitude.toFixed(5)}, ${center.longitude.toFixed(5)}`;
      }
      send(finalAddress);
    } finally {
      // A point is confirmed once: the screen is closing, and a second tap would add the stop
      // again. If it could not be saved, the rider can try again.
      confirmingRef.current = confirmed;
      if (mountedRef.current) setConfirming(false);
    }
  };

  const isPickup = mode === 'pickup';
  const confidence = pinConfidence(source);
  // Blind, the words are the ones over the button.
  const showConfidence = !isGeocoding && !!display && !blind && !tooFar;
  // Neutral: green was 2.3:1 on the card, and orange 3.3:1. The words and the icon say which one it is.
  const noteColor = isDark ? darkColors.text.primary : colors.neutral[700];

  // BUG-282 (revised) — cache-then-GPS centering, skipped entirely when the
  // caller already handed us a valid initialLocation.
  const cachedFallback = useTwoStageUserCenter(!initialLocation);
  // Where the map opens. The phone may find the rider some seconds later, and another camera mounts there:
  // only while the map is still where it opened. Moved by the rider, it stays under the pin they left (TG-8).
  const [opening, setOpening] = useState<[number, number]>(given ? [given.longitude, given.latitude] : FALLBACK_CENTER);
  const openingZoom = (at: [number, number]) =>
    at === FALLBACK_CENTER ? getMapFallbackZoom(Dimensions.get('window').width) : pickerZoomFor(!!seeded);
  useEffect(() => {
    if (!cachedFallback) return;
    setOpening((at) => {
      const moved = placedRef.current && haversineDistance(centerRef.current, { latitude: at[1], longitude: at[0] }) > 20;
      return moved ? at : cachedFallback;
    });
  }, [cachedFallback]);
  // That camera opens on the streets, before the map says its zoom.
  useEffect(() => { if (opening !== FALLBACK_CENTER) seenFrom(false); }, [opening, seenFrom]);
  // A load builds the map again, and its camera opens where the pin was. Read once per camera, as Mapbox does:
  // a later render says nothing new about where it opened.
  const openedRef = useRef<{ load: number; opening: [number, number]; at: [number, number]; zoom: number }>({ load, opening, at: opening, zoom: openingZoom(opening) });
  if (openedRef.current.opening !== opening) openedRef.current = { load, opening, at: opening, zoom: openingZoom(opening) };
  else if (openedRef.current.load !== load) {
    const { longitude, latitude } = centerRef.current;
    openedRef.current = { load, opening, at: placedRef.current ? [longitude, latitude] : opening, zoom: tooFar ? openingZoom(opening) : pickerZoomFor(!!seeded) };
  }

  if (!MapboxGL) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24, backgroundColor: isDark ? cubanDark.bg.paper : colors.neutral[100] }}>
        <Text variant="body" color="primary" style={{ textAlign: 'center' }}>
          {t('map.unavailable', { defaultValue: 'Mapa no disponible' })}
        </Text>
        <Text testID="confirm-reason" variant="bodySmall" color="secondary" style={{ textAlign: 'center', marginTop: 8 }}>
          {confirmNeedsMap}
        </Text>
        <Button title={t('common.close', { defaultValue: 'Cerrar' })} onPress={onClose} className="mt-4" />
      </View>
    );
  }

  const off = buttonDisabledColors[isDark ? 'dark' : 'light'];
  const confirmLabel = showConfidence && confidence === 'none'
    ? t('ride.confirm_anyway', { defaultValue: 'Confirmar de todos modos' })
    : t('ride.confirm_location');
  // The bar of the phone is over the screen: "Confirmar" goes above it.
  const buttonBottom = Math.max(insets.bottom + 12, 24);
  const other = counterpart && isFinitePoint(counterpart.location) ? counterpart : null;

  return (
    <View style={{ flex: 1 }}>
      {/* The map reaches the top edge of the phone. Without this the clock stayed white on it (1.24:1). */}
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {/* Map */}
      <MapboxGL.MapView
        // Native events go to the current callback: a new load needs its own native view.
        key={`map-${load}`}
        ref={mapRef}
        style={{ flex: 1 }}
        styleURL={map.styleURL}
        localizeLabels={{ locale: mapLabelLocale(i18n.language) }}
        onLayout={(e: { nativeEvent: { layout: { width: number; height: number } } }) => {
          mapLayoutRef.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
        }}
        onDidFinishLoadingStyle={map.onLoaded}
        onTouchStart={() => {
          touchesRef.current += 1;
          rest.touched();
        }}
        onPress={async (feature: any) => {
          const x = feature?.properties?.screenPointX;
          const y = feature?.properties?.screenPointY;
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          try {
            // Tap a place → fly the pin there. The camera move ends in
            // onMapIdle, which reverse-geocodes like any hand drag — the
            // address still comes from the geocoder, never the tile label.
            const half = 22;
            const hits = await mapRef.current?.queryRenderedFeaturesInRect(
              [y - half, x - half, y + half, x + half],
              undefined,
              [POI_LAYER_ID],
            );
            const coords = (hits?.features?.[0]?.geometry as { coordinates?: number[] } | undefined)?.coordinates;
            if (!Array.isArray(coords)) return;
            const [lng, lat] = coords;
            if (!Number.isFinite(lng) || !Number.isFinite(lat) || confirmingRef.current) return;
            void triggerSelection();
            const animationDuration = reducedMotion ? 0 : 450;
            rest.sent(animationDuration);
            cameraRef.current?.setCamera({ centerCoordinate: [lng, lat], animationDuration });
          } catch {
            /* a missed tap is just a missed tap */
          }
        }}
        // TG-8: the Mapbox logo and attribution, right above «Confirmar».
        {...mapboxOrnaments(buttonBottom + Math.max(CONFIRM_BUTTON_HEIGHT, confirmBarHeight))}
        // Natural map orientation in the pin picker: let the user rotate AND
        // tilt the map with two fingers (was hard-disabled). The address is
        // derived from getCenter() (the screen-center pixel), which is
        // rotation-invariant and pitch-consistent, and the static pin tip sits
        // at that same center — so orienting the map never shifts the picked
        // point. The compass appears only when rotated (fadeWhenNorth) and
        // tapping it snaps the bearing back to north; placed under the top
        // address bar so it doesn't collide with it.
        compassEnabled={true}
        compassFadeWhenNorth={true}
        compassViewPosition={1}
        compassViewMargins={{ x: 16, y: clock + 80 }}
        scaleBarEnabled={false}
        scrollEnabled={true}
        zoomEnabled={true}
        pitchEnabled={true}
        rotateEnabled={true}
        onCameraChanged={(state?: { properties?: { center?: unknown; zoom?: unknown } }) => {
          setLifted(true);
          // The pin is over the middle the camera says now, also when it did not move (opening, a zoom). A
          // move that does not say where leaves "Confirmar" waiting for the map to say it, and the answers asked
          // before it are dropped (cross-review of #2074, rider-map-v4 B2, v5 B2 and B3).
          cameraMoveRef.current += 1;
          const zoom = state?.properties?.zoom;
          if (typeof zoom === 'number') seenFrom(zoom < MIN_PICK_ZOOM);
          const point = mapPoint(state?.properties?.center);
          rest.moved(point);
          if (point) centerRef.current = point;
          placedRef.current = point !== null;
          if (point) leavePlace(point);
        }}
        onMapIdle={handleMapIdle}
      >
        {/* BUG-282 — key forces Camera remount when the rider's position resolves
            asynchronously (cachedFallback). defaultSettings only applies
            on first mount, so without the key change the camera would
            stay glued to the whole island for the entire picker session. */}
        <MapboxGL.Camera
          ref={cameraRef}
          key={`cam-${opening[0].toFixed(4)},${opening[1].toFixed(4)}`}
          defaultSettings={{
            centerCoordinate: openedRef.current.at,
            zoomLevel: openedRef.current.zoom,
          }}
        />

        <MapboxGL.Images images={MAP_PIN_IMAGES} />
        {map.ready && (
          <>
            <MapBase theme={map.theme} places />
            <MapFloors />
            <PlacesLayer theme={map.theme} />
            {/* Orientation while dragging the map under the fixed pin: without
                this the rider has no anchor for where they actually are. */}
            <MapboxGL.LocationPuck visible puckBearing="heading" puckBearingEnabled {...selfPuck(map.theme)} />
            {/* The other end of the trip, for orientation: picking the dropoff
                while the pickup is off-screen is picking blind. Static, never
                interactive — the only pin that moves here is the center one. */}
            <PinLayers
              tokens={map.tokens}
              pickup={other?.mode === 'pickup' ? other.location : null}
              dropoff={other?.mode === 'dropoff' ? other.location : null}
              stops={NO_STOPS}
              offsets={NO_OFFSETS}
            />
          </>
        )}
      </MapboxGL.MapView>

      <MapVeil key={`veil-${load}`} map={map} onGone={() => setUnveiledLoad(load)} />

      {/* The pin: its tip on the exact middle of the map, which is the point that is sent. A shape
          with a tip leaves the street under it readable; a flat disc was taken for one more place
          of the map (BUG-292). Without a map there is nothing to point at. */}
      {!noMap && (
        <View pointerEvents="none" style={{ position: 'absolute', top: '50%', left: '50%', width: 0, height: 0 }}>
          <Animated.View
            style={{
              position: 'absolute',
              left: -5,
              top: -2,
              width: 10,
              height: 4,
              borderRadius: 4,
              backgroundColor: 'rgba(0,0,0,0.28)',
              opacity: shadowOpacity,
              transform: [{ scaleX: shadowScale }],
            }}
          />
          <Animated.View
            testID="picker-pin"
            accessibilityLabel={isPickup ? t('map.pickup_marker') : t('map.dropoff_marker')}
            style={{ position: 'absolute', ...pinBox(isPickup), transform: [{ translateY: pinLift }] }}
          >
            {isPickup ? <PickupOnNeedle tokens={map.tokens} /> : <DropoffPin />}
          </Animated.View>
        </View>
      )}

      {/* Top address bar */}
      <View
        testID="picker-address"
        style={{
          position: 'absolute',
          top: clock + 12,
          left: 16,
          right: 16,
          backgroundColor: isDark ? cubanDark.bg.elev1 : colors.brand.white,
          borderRadius: 12,
          paddingHorizontal: 16,
          paddingVertical: 14,
          flexDirection: 'row',
          alignItems: 'center',
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.1,
          shadowRadius: 8,
          elevation: 4,
        }}
      >
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('common:back')}
          style={{ minWidth: 44, minHeight: 44, marginLeft: -12, marginVertical: -8, marginRight: 2, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name="arrow-back" size={22} color={isDark ? darkColors.text.primary : colors.neutral[800]} />
        </Pressable>

        <View style={{ flex: 1 }}>
          {confirmHint === 'old_pickup' ? (
            // Very large letters stop here: on a short phone the card would cover the pin it asks about.
            <Text variant="bodySmall" color="primary" maxFontSizeMultiplier={1.4} style={{ marginBottom: 4, fontWeight: '600' }}>
              {oldPickupPrompt}
            </Text>
          ) : (
          <Text variant="caption" color="secondary" style={{ marginBottom: 2 }}>
            {confirmHint === 'zone'
              ? t('ride.zone_adjust_prompt', { defaultValue: 'Es una zona amplia. Ajusta el pin al lugar exacto' })
              : confirmPrompt
                ? isPickup
                  ? t('ride.confirm_pickup_pin_prompt', { defaultValue: '¿Te recogemos aquí? Ajústalo si no' })
                  : t('ride.confirm_pin_prompt', { defaultValue: '¿El destino es aquí? Ajústalo si no' })
                : isPickup
                  ? t('ride.pickup', { defaultValue: 'Recogida' })
                  : t('ride.dropoff', { defaultValue: 'Destino' })}
          </Text>
          )}
          {tooFar ? (
            <Text variant="bodySmall" numberOfLines={2}>
              {t('ride.map_come_closer', { defaultValue: 'Acerca el mapa para elegir el punto' })}
            </Text>
          ) : isGeocoding ? (
            <Animated.View
              style={{
                height: 14,
                backgroundColor: isDark ? colors.skeleton.dark : colors.skeleton.light,
                borderRadius: 4,
                width: '80%',
                opacity: shimmerOpacity,
              }}
            />
          ) : display?.line1 ? (
            // POI within a few meters → name on top (bold), address below (Bug 2b)
            <>
              <Text variant="bodySmall" numberOfLines={1} style={{ fontWeight: '700' }}>
                {display.line1}
              </Text>
              <Text variant="caption" color="secondary" numberOfLines={1}>
                {display.line2}
              </Text>
            </>
          ) : (
            <Text variant="bodySmall" numberOfLines={2}>
              {display?.line2 ?? t('ride.move_map')}
            </Text>
          )}
          {/* Confidence — the geocoder's own verdict on the point under the
              tip. `near` (a street within 200 m) says nothing: that is the
              normal case. */}
          {showConfidence && confidence === 'exact' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
              <Ionicons name="checkmark-circle" size={12} color={noteColor} />
              <Text variant="caption" style={{ color: noteColor, marginLeft: 4 }}>
                {t('ride.pin_exact', { defaultValue: 'Dirección exacta' })}
              </Text>
            </View>
          )}
          {showConfidence && confidence === 'none' && (
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
              <Ionicons name="alert-circle" size={12} color={noteColor} />
              <Text variant="caption" style={{ color: noteColor, marginLeft: 4, flex: 1, fontWeight: '600' }}>
                {t('ride.pin_no_street', { defaultValue: 'Sin calle cercana. Acerca el pin a una calle' })}
              </Text>
            </View>
          )}
        </View>
      </View>

      {/* "Center on my location" FAB — sits just above the confirm button,
         bottom-right (mirrors the recenter FAB in RideMapView). Tapping it
         flies the camera to the user's GPS; onMapIdle then moves the pin and
         refreshes the address, so the picked point becomes their location. */}
      {!noMap && (
        <Pressable
          onPress={handleGoToMyLocation}
          disabled={isLocating}
          accessibilityRole="button"
          accessibilityLabel={t('ride.center_on_me', { defaultValue: 'Centrar en mi ubicación' })}
          hitSlop={8}
          style={{
            position: 'absolute',
            right: 16,
            bottom: buttonBottom + CONFIRM_BUTTON_HEIGHT + 16,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: isDark ? cubanDark.bg.elev1 : colors.brand.white,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 3 },
            shadowOpacity: 0.18,
            shadowRadius: 6,
            elevation: 4,
          }}
        >
          {isLocating ? (
            <ActivityIndicator size="small" color={map.tokens.base.labelStrong} />
          ) : (
            <Ionicons name="locate" size={22} color={map.tokens.base.labelStrong} />
          )}
        </Pressable>
      )}

      {/* Bottom confirm button */}
      <View
        testID="confirm-bar"
        onLayout={(e) => setConfirmBarHeight(e.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          bottom: buttonBottom,
          left: 16,
          right: 16,
        }}
      >
        {/* "Reintentar" is under the message in the middle of the map (MapVeil). */}
        {(noMap || blind) && (
          <Text testID="confirm-reason" variant="caption" style={{ color: map.tokens.base.labelStrong, textAlign: 'center', marginBottom: 8 }}>
            {confirmNeedsMap}
          </Text>
        )}
        <Pressable
          onPress={handleConfirm}
          disabled={!canConfirm || confirming}
          accessibilityRole="button"
          // Its own name: while it confirms, the words give way to the spinner.
          accessibilityLabel={confirmLabel}
          accessibilityState={{ disabled: !canConfirm || confirming, busy: confirming }}
          accessibilityHint={noMap || blind ? confirmNeedsMap : undefined}
          style={{
            backgroundColor: canConfirm ? colors.brand.orange : off.fill,
            borderRadius: 14,
            paddingVertical: 16,
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: CONFIRM_BUTTON_HEIGHT,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.15,
            shadowRadius: 6,
            elevation: 3,
          }}
        >
          {confirming ? (
            <ActivityIndicator color={colors.brand.black} />
          ) : (
            <Text
              variant="body"
              style={{
                // Black on the orange, 6.3:1. White is 3.3:1.
                color: canConfirm ? colors.brand.black : off.label,
                fontWeight: '700',
                fontSize: 16,
                textAlign: 'center',
              }}
            >
              {confirmLabel}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}
