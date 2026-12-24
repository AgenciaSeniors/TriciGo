import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, Image, StyleSheet, Text, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { getMotionLevel, useMotionLevel } from './motionStore';
import { openingWasSlow } from './level';
import { openingEnds } from './openingCover';
import { OPENING_EXIT, OPENING_MS, OPENING_STILL_MS, openingLayout, openingTracks, type Box } from './openingTimeline';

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
  /** Told once whether the movement stuttered on this phone. */
  onMeasured?: (slow: boolean) => void;
}

/**
 * The background and the pin of the native splash (app.json: imageWidth 120 on
 * #0F0F23, centred), so there is no jump when it hides under this layer.
 */
const BACKGROUND = '#0F0F23';
const PIN = 120;

/** Straight pieces of one colour, from the centre of the turned square they are in. */
const pieces = (boxes: readonly Box[], far: number, colour: string) => boxes.map(({ left, top, ...size }) => (
  <View key={`${colour} ${left} ${top}`} style={{ position: 'absolute', left: far + left, top: far + top, ...size, backgroundColor: colour }} />
));

export function OpeningSplash({
  visible,
  playing = true,
  onPinLoad,
  onMoved,
  tagline,
  pinSource,
  wordmarkSource,
  onMeasured,
}: OpeningSplashProps) {
  const { t } = useTranslation('common');
  const { width, height } = useWindowDimensions();
  // One layout for the whole opening. Turning "reduce motion" on while it plays
  // does stop it: everything goes to its place and the screen does not open in two.
  const level = useRef(getMotionLevel()).current;
  const moves = level !== 'basic';
  const levelNow = useMotionLevel();
  const calmedRef = useRef(false);
  if (moves && levelNow === 'basic') calmedRef.current = true;
  const calmed = calmedRef.current;
  const exitLevel = calmed ? 'basic' : level;
  const clock = useRef(new Animated.Value(0)).current;
  const overlay = useRef(new Animated.Value(1)).current;
  const doors = useRef(new Animated.Value(0)).current;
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
    const animation = exit.doorsMs > 0
      ? Animated.timing(doors, { toValue: 1, duration: exit.doorsMs, easing: Easing.inOut(Easing.quad), useNativeDriver: true })
      : Animated.timing(overlay, { toValue: 0, duration: exit.fadeMs, easing: Easing.out(Easing.quad), useNativeDriver: true });
    animation.start();
    // By the clock and not by the end of the animation: the app must never stay
    // covered because an animation did not report that it finished.
    const unmount = setTimeout(() => {
      setMounted(false);
      openingEnds();
    }, exit.doorsMs + exit.fadeMs + 40);
    return () => {
      clearTimeout(unmount);
      animation.stop();
    };
  }, [visible, exitLevel, overlay, doors]);

  // Android can leave its own bars out of the height of the window, and the
  // opening is drawn under them: the halves have to cover the whole screen.
  const layout = useMemo(() => openingLayout(width, Math.max(height, Dimensions.get('screen').height)), [width, height]);
  const moving = useMemo(() => {
    const tracks = openingTracks();
    const during = ({ inputRange, outputRange, extrapolate }: (typeof tracks)[keyof typeof tracks], from: number, to: number) => (
      clock.interpolate({ inputRange, outputRange: outputRange.map((v) => from + (to - from) * v), extrapolate })
    );
    const opening = (to: number) => doors.interpolate({ inputRange: [0, 1], outputRange: [0, to] });
    const turn = (layout.angle * Math.PI) / 180;
    // What is not in the turned square goes with its half along the same line.
    const along = (travel: number) => [{ translateX: opening(travel * Math.cos(turn)) }, { translateY: opening(travel * Math.sin(turn)) }];
    return {
      pinX: during(tracks.aside, 0, layout.pin.x),
      pinScale: during(tracks.aside, 1, layout.pin.scale),
      windowX: during(tracks.aside, layout.window.shift, 0),
      nameX: during(tracks.aside, layout.name.inWindow + layout.name.hidden, layout.name.inWindow),
      coverY: during(tracks.strike, 0, layout.coverTravel),
      leftHalf: opening(-layout.leftTravel),
      rightHalf: opening(layout.rightTravel),
      withLeft: along(-layout.leftTravel),
      withRight: along(layout.rightTravel),
    } as const;
  }, [clock, doors, layout]);
  const appears = useMemo(() => clock.interpolate({
    inputRange: [OPENING_STILL_MS / OPENING_MS.basic, (OPENING_STILL_MS + 240) / OPENING_MS.basic],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [clock]);

  // From here the two halves are what covers the app. Until then a plain
  // background does: a turned edge can let a thread of light through.
  const openedRef = useRef(false);
  if (!visible && OPENING_EXIT[exitLevel].doorsMs > 0) openedRef.current = true;

  if (!mounted) return null;

  // Android fades every image in for 300 ms unless told not to.
  const pin = <Image source={pinSource} resizeMode="contain" fadeDuration={0} onLoadEnd={onPinLoad} style={styles.pin} />;
  const line = <Text style={styles.tagline}>{tagline}</Text>;
  const halves = level === 'full';
  const { far } = layout;
  const square = { marginLeft: layout.boltX - far, marginTop: -far, width: 2 * far, height: 2 * far, transform: [{ rotate: `${layout.angle}deg` }] };

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      // Fading, the pieces under the others would show through.
      needsOffscreenAlphaCompositing={calmed}
      style={[StyleSheet.absoluteFill, styles.overlay, { opacity: overlay, backgroundColor: openedRef.current ? 'transparent' : BACKGROUND }]}
      accessibilityLabel={t('splash.loading_a11y', { defaultValue: 'TriciGo cargando' })}
      testID="opening"
    >
      <View style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {moves ? (
          <>
            <View style={[styles.square, square]} pointerEvents="none">
              {halves ? (
                <Animated.View testID="opening-door-right" style={[StyleSheet.absoluteFill, { transform: [{ translateX: moving.rightHalf }] }]}>
                  {pieces(layout.edge, far, colors.brand.orange)}
                  {pieces(layout.right, far, BACKGROUND)}
                </Animated.View>
              ) : null}
              <Animated.View testID="opening-door-left" style={[StyleSheet.absoluteFill, { transform: [{ translateX: moving.leftHalf }] }]}>
                {halves ? pieces(layout.left, far, BACKGROUND) : null}
                {pieces(layout.bolt, far, colors.brand.orange)}
                {/* Uncovers the bolt from top to bottom. It is part of this half: struck or not, it leaves with it. */}
                <Animated.View testID="opening-cover" style={[StyleSheet.absoluteFill, { transform: [{ translateY: moving.coverY }] }]}>
                  {pieces([layout.cover], far, BACKGROUND)}
                </Animated.View>
              </Animated.View>
            </View>
            <Animated.View style={[styles.stage, { transform: moving.withLeft }]}>
              <Animated.View style={{ transform: [{ translateX: moving.pinX }, { scale: moving.pinScale }] }}>{pin}</Animated.View>
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, { transform: moving.withRight }]}>
              <View style={styles.stage}>
                <Animated.View
                  style={[styles.window, { width: layout.window.width, height: layout.window.height, left: layout.window.x, transform: [{ translateX: moving.windowX }] }]}
                >
                  <Animated.View style={{ transform: [{ translateX: moving.nameX }] }}>
                    <Image source={wordmarkSource} fadeDuration={0} resizeMode="contain" style={{ width: layout.name.width, height: layout.name.height }} />
                  </Animated.View>
                </Animated.View>
              </View>
              <View style={styles.taglineBox}>{line}</View>
            </Animated.View>
          </>
        ) : (
          <>
            <View style={styles.stage}>
              {pin}
              <Animated.View style={[styles.stillName, { opacity: appears }]}>
                <Image source={wordmarkSource} fadeDuration={0} resizeMode="contain" style={{ width: layout.name.width, height: layout.name.height }} />
              </Animated.View>
            </View>
            <View style={styles.taglineBox}>{line}</View>
          </>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { zIndex: 10000, overflow: 'hidden' },
  /** Its children are placed from the centre of the screen. */
  stage: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  /** From the real centre, like the pin and the name. */
  square: { position: 'absolute', left: '50%', top: '50%' },
  pin: { width: PIN, height: PIN },
  window: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  stillName: { position: 'absolute', top: '50%', marginTop: PIN / 2 + 8 },
  taglineBox: { position: 'absolute', bottom: 48, left: 0, right: 0, alignItems: 'center' },
  tagline: { color: 'rgba(255,255,255,0.65)', fontSize: 12, letterSpacing: 4, fontWeight: '600', textTransform: 'uppercase' },
});
