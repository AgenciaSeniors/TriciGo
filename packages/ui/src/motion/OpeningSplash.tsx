import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { getMotionLevel, useMotionLevel } from './motionStore';
import { openingWasSlow } from './level';
import { openingEnds } from './openingCover';
import { OPENING_EXIT, OPENING_LAYOUT, OPENING_MS, OPENING_STILL_MS, openingTracks } from './openingTimeline';

export interface OpeningSplashProps {
  /** When false the opening gives way to the app and unmounts. */
  visible: boolean;
  /** The native splash is gone: the movement starts. Until then this layer is still. */
  playing?: boolean;
  /** The white pin is on screen: the native splash can hide (useOpeningDrawn). */
  onPinLoad?: () => void;
  /** The movement is over: the opening may leave (useOpeningVisible). */
  onMoved: () => void;
  /** Small line at the bottom: what tells the driver app from the rider one. */
  tagline: string;
  /**
   * The white pin the native splash shows: assets/adaptive-icon.png at the size
   * it is drawn (360 px for 120 dp). The 1024 px one took longer to decode.
   */
  pinSource: ImageSourcePropType;
  wordmarkSource: ImageSourcePropType;
  vehicleSource: ImageSourcePropType;
  /** Told once whether the movement stuttered on this phone. */
  onMeasured?: (slow: boolean) => void;
}

/**
 * The background and the pin of the native splash (app.json: imageWidth 120 on
 * #0F0F23, centred), so there is no jump when it hides under this layer.
 */
const BACKGROUND = '#0F0F23';
const PIN = 120;
const VEHICLE = 150;
const ROAD_WIDTH = 240;
/** Under this height the group shrinks to fit. */
const FULL_HEIGHT = 560;

export function OpeningSplash({
  visible,
  playing = true,
  onPinLoad,
  onMoved,
  tagline,
  pinSource,
  wordmarkSource,
  vehicleSource,
  onMeasured,
}: OpeningSplashProps) {
  const { t } = useTranslation('common');
  const { width, height } = useWindowDimensions();
  // One layout for the whole opening. Turning "reduce motion" on while it plays
  // does stop it: everything goes to its place and there is no wave.
  const level = useRef(getMotionLevel()).current;
  const moves = level !== 'basic';
  const levelNow = useMotionLevel();
  const calmedRef = useRef(false);
  if (moves && levelNow === 'basic') calmedRef.current = true;
  const calmed = calmedRef.current;
  const exitLevel = calmed ? 'basic' : level;
  const clock = useRef(new Animated.Value(0)).current;
  const overlay = useRef(new Animated.Value(1)).current;
  const wave = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(true);
  const measuredRef = useRef(onMeasured);
  measuredRef.current = onMeasured;
  const movedRef = useRef(onMoved);
  movedRef.current = onMoved;

  useEffect(() => {
    if (!playing || calmed) return;
    const total = OPENING_MS[level];
    const gaps: number[] = [];
    let last = 0;
    // The clock is linear and runs on the interface thread: what it advanced
    // between two frames is the time that frame took.
    const listener = moves
      ? clock.addListener(({ value }) => {
        gaps.push((value - last) * total);
        last = value;
      })
      : null;
    const animation = Animated.timing(clock, { toValue: 1, duration: total, easing: Easing.linear, useNativeDriver: true });
    animation.start(({ finished }) => {
      if (listener !== null) clock.removeListener(listener);
      if (!finished) return;
      if (moves) measuredRef.current?.(openingWasSlow(gaps));
      movedRef.current();
    });
    return () => {
      if (listener !== null) clock.removeListener(listener);
      animation.stop();
    };
  }, [playing, clock, level, moves, calmed]);

  // What was moving has just been stopped by the effects it belongs to.
  useEffect(() => {
    if (!calmed) return;
    clock.setValue(1);
    movedRef.current();
  }, [calmed, clock]);

  // Whatever waits for the opening never waits for one that is not there.
  useEffect(() => openingEnds, []);

  useEffect(() => {
    if (visible) return;
    const exit = OPENING_EXIT[exitLevel];
    const animation = Animated.parallel([
      ...(exit.waveMs > 0
        ? [Animated.timing(wave, { toValue: 1, duration: exit.waveMs, easing: Easing.in(Easing.quad), useNativeDriver: true })]
        : []),
      Animated.timing(overlay, { toValue: 0, delay: exit.fadeDelayMs, duration: exit.fadeMs, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]);
    animation.start();
    // By the clock and not by the end of the animation: the app must never stay
    // covered because an animation did not report that it finished.
    const unmount = setTimeout(() => {
      setMounted(false);
      openingEnds();
    }, exit.fadeDelayMs + exit.fadeMs + 40);
    return () => {
      clearTimeout(unmount);
      animation.stop();
    };
  }, [visible, exitLevel, overlay, wave]);

  const parts = useMemo(() => {
    if (level === 'basic') {
      const total = OPENING_MS.basic;
      const fade = clock.interpolate({ inputRange: [OPENING_STILL_MS / total, (OPENING_STILL_MS + 240) / total], outputRange: [0, 1], extrapolate: 'clamp' });
      return { fade } as const;
    }
    const tracks = openingTracks(level);
    const at = (name: keyof typeof tracks) => clock.interpolate(tracks[name]);
    // Two layers that slide against each other uncover the orange pin from left to right.
    return {
      maskX: clock.interpolate({ ...tracks.fill, outputRange: tracks.fill.outputRange.map((v) => (v - 1) * PIN) }),
      pinInMaskX: clock.interpolate({ ...tracks.fill, outputRange: tracks.fill.outputRange.map((v) => (1 - v) * PIN) }),
      pinY: at('pinY'),
      pinScale: at('pinScale'),
      road: at('road'),
      vehicleX: at('vehicleX'),
      vehicleOpacity: at('vehicleOpacity'),
      wordmark: at('wordmark'),
      wordmarkShift: at('wordmarkShift'),
    } as const;
  }, [clock, level]);

  if (!mounted) return null;

  // Android fades every image in for 300 ms unless told not to.
  const whitePin = <Image source={pinSource} resizeMode="contain" fadeDuration={0} onLoadEnd={onPinLoad} style={styles.pin} />;
  const orangePin = <Image source={pinSource} fadeDuration={0} resizeMode="contain" style={[styles.pin, { tintColor: colors.brand.orange }]} />;
  const fit = Math.min(1, height / FULL_HEIGHT);
  // From where the pin stopped to the farthest corner.
  const waveY = OPENING_LAYOUT.pinY * fit;
  const reach = Math.hypot(width / 2, height / 2 - waveY);

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, styles.overlay, { opacity: overlay }]}
      accessibilityLabel={t('splash.loading_a11y', { defaultValue: 'TriciGo cargando' })}
      testID="opening"
    >
      <View style={[styles.stage, { transform: [{ scale: fit }] }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {'fade' in parts ? (
          <>
            <View style={styles.pinBox}>
              {whitePin}
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: parts.fade }]}>{orangePin}</Animated.View>
            </View>
            <Animated.View style={[styles.part, styles.stillWordmark, { opacity: parts.fade }]}>
              <Image source={wordmarkSource} fadeDuration={0} resizeMode="contain" style={styles.wordmark} />
            </Animated.View>
          </>
        ) : (
          <>
            <Animated.View style={[styles.pinBox, { transform: [{ translateY: parts.pinY }, { scale: parts.pinScale }] }]}>
              {whitePin}
              <Animated.View style={[styles.mask, { transform: [{ translateX: parts.maskX }] }]}>
                <Animated.View style={{ transform: [{ translateX: parts.pinInMaskX }] }}>{orangePin}</Animated.View>
              </Animated.View>
            </Animated.View>
            <Animated.View style={[styles.part, styles.movingWordmark, { opacity: parts.wordmark, transform: [{ translateY: parts.wordmarkShift }] }]}>
              <Image source={wordmarkSource} fadeDuration={0} resizeMode="contain" style={styles.wordmark} />
            </Animated.View>
            <Animated.View testID="opening-vehicle" style={[styles.part, styles.vehicleBox, { opacity: parts.vehicleOpacity, transform: [{ translateX: parts.vehicleX }] }]}>
              <Image source={vehicleSource} fadeDuration={0} resizeMode="contain" style={styles.vehicle} />
            </Animated.View>
            <Animated.View style={[styles.part, styles.road, { transform: [{ scaleX: parts.road }] }]} />
          </>
        )}
      </View>
      <View style={styles.taglineBox} pointerEvents="none">
        <Text style={styles.tagline}>{tagline}</Text>
      </View>
      {!visible && OPENING_EXIT[exitLevel].waveMs > 0 ? (
        <View style={styles.stage} pointerEvents="none">
          <Animated.View
            testID="opening-wave"
            style={[
              styles.part,
              styles.wave,
              { marginTop: waveY - PIN / 2, transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [0, (reach * 2) / PIN] }) }] },
            ]}
          />
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { zIndex: 10000, backgroundColor: BACKGROUND, overflow: 'hidden' },
  stage: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  /** Every part hangs from the centre of the screen. */
  part: { position: 'absolute', top: '50%', alignSelf: 'center' },
  pinBox: { width: PIN, height: PIN },
  pin: { width: PIN, height: PIN },
  mask: { ...StyleSheet.absoluteFillObject, overflow: 'hidden' },
  wordmark: { width: 220, height: 52 },
  movingWordmark: { marginTop: OPENING_LAYOUT.wordmarkY - 26 },
  stillWordmark: { marginTop: PIN / 2 + 8 },
  vehicleBox: { marginTop: OPENING_LAYOUT.vehicleY - VEHICLE / 2 },
  vehicle: { width: VEHICLE, height: VEHICLE },
  road: { marginTop: OPENING_LAYOUT.roadY, width: ROAD_WIDTH, height: 3, borderRadius: 2, backgroundColor: '#3A3A55' },
  wave: { width: PIN, height: PIN, borderRadius: PIN / 2, backgroundColor: colors.brand.orange },
  taglineBox: { position: 'absolute', bottom: 48, left: 0, right: 0, alignItems: 'center' },
  tagline: { color: 'rgba(255,255,255,0.65)', fontSize: 12, letterSpacing: 4, fontWeight: '600', textTransform: 'uppercase' },
});
