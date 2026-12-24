import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { isFirstOpening, openingChosen } from './firstOpening';
import { getMotionLevel, useMotionLevel } from './motionStore';
import { openingWasSlow } from './level';
import { OpeningBolt } from './OpeningBolt';
import { openingEnds } from './openingCover';
import { OPENING_BACKGROUND, openingStyles } from './openingDrawing';
import { OpeningHops } from './OpeningHops';
import { HOPS_EXIT_MS, HOPS_MS, type HopVehicle } from './hopsTimeline';
import { OPENING_EXIT, OPENING_MS, OPENING_STILL_MS } from './openingTimeline';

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
  /** The pictures of the first opening on a phone. Without them it is the everyday one. */
  vehicles?: Record<HopVehicle, ImageSourcePropType>;
  /** Told once whether the movement stuttered on this phone. */
  onMeasured?: (slow: boolean) => void;
  /** It broke. The app goes on without it: only for the report of errors. */
  onError?: (error: Error) => void;
}

/** The pin of the native splash (app.json: imageWidth 120, centred), so there is no jump when it hides. */
const PIN = 120;

/**
 * The opening is a decoration above the app. If it breaks the app goes on, in
 * both apps, and so does whatever waited for it: also when it breaks before it
 * is ever mounted, when no effect of its own can tell that it is not there.
 */
class OpeningGuard extends Component<{ onBroken: (error: Error) => void; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidCatch(error: Error) {
    this.props.onBroken(error);
  }

  render() {
    return this.state.broken ? null : this.props.children;
  }
}

export function OpeningSplash({ onError, ...props }: OpeningSplashProps) {
  const broken = (error: Error) => {
    openingEnds();
    // Neither the native splash nor the app waits for it.
    props.onPinLoad?.();
    props.onMoved();
    onError?.(error);
  };
  return <OpeningGuard onBroken={broken}><Opening {...props} /></OpeningGuard>;
}

function Opening({
  visible,
  playing = true,
  onPinLoad,
  onMoved,
  tagline,
  pinSource,
  wordmarkSource,
  vehicles,
  onMeasured,
}: Omit<OpeningSplashProps, 'onError'>) {
  const { t } = useTranslation('common');
  // One drawing for the whole opening. Turning "reduce motion" on while it plays
  // does stop it: everything goes to its place and it leaves with a fade.
  const level = useRef(getMotionLevel()).current;
  const moves = level !== 'basic';
  const hops = useRef(moves && isFirstOpening() ? vehicles : undefined).current;
  const total = hops ? HOPS_MS : OPENING_MS[level];
  const levelNow = useMotionLevel();
  const calmedRef = useRef(false);
  if (moves && levelNow === 'basic') calmedRef.current = true;
  const calmed = calmedRef.current;
  /** How it leaves: opening onto the app for this long, or fading. */
  const { doorsMs: opensMs, fadeMs } = calmed ? OPENING_EXIT.basic : hops ? { doorsMs: HOPS_EXIT_MS, fadeMs: 0 } : OPENING_EXIT[level];
  const clock = useRef(new Animated.Value(0)).current;
  const overlay = useRef(new Animated.Value(1)).current;
  const opens = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(true);
  const measuredRef = useRef(onMeasured);
  measuredRef.current = onMeasured;
  const movedRef = useRef(onMoved);
  movedRef.current = onMoved;

  useEffect(() => openingChosen(!!hops), [hops]);

  useEffect(() => {
    if (!playing || calmed) return;
    // The first opening after an install is always slower: it says nothing of the phone.
    const measures = moves && !hops;
    const gaps: number[] = [];
    let last = 0;
    // The clock is linear and runs on the interface thread: what it advanced
    // between two frames is the time that frame took.
    const listener = measures
      ? clock.addListener(({ value }) => {
        gaps.push((value - last) * total);
        last = value;
      })
      : null;
    const animation = Animated.timing(clock, { toValue: 1, duration: total, easing: Easing.linear, useNativeDriver: true });
    animation.start(({ finished }) => {
      if (listener !== null) clock.removeListener(listener);
      if (!finished) return;
      if (measures) measuredRef.current?.(openingWasSlow(gaps));
      movedRef.current();
    });
    return () => {
      if (listener !== null) clock.removeListener(listener);
      animation.stop();
    };
  }, [playing, clock, total, hops, moves, calmed]);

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
    const animation = opensMs > 0
      // The halves take their time at both ends; the tricycle starts and goes.
      ? Animated.timing(opens, { toValue: 1, duration: opensMs, easing: hops ? Easing.in(Easing.quad) : Easing.inOut(Easing.quad), useNativeDriver: true })
      : Animated.timing(overlay, { toValue: 0, duration: fadeMs, easing: Easing.out(Easing.quad), useNativeDriver: true });
    animation.start();
    // By the clock and not by the end of the animation: the app must never stay
    // covered because an animation did not report that it finished.
    const unmount = setTimeout(() => {
      setMounted(false);
      openingEnds();
    }, opensMs + fadeMs + 40);
    return () => {
      clearTimeout(unmount);
      animation.stop();
    };
  }, [visible, opensMs, fadeMs, hops, overlay, opens]);

  const appears = useMemo(() => clock.interpolate({
    inputRange: [OPENING_STILL_MS / OPENING_MS.basic, (OPENING_STILL_MS + 240) / OPENING_MS.basic],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [clock]);

  // From here the drawing itself is what covers the app. Until then a plain
  // background does: a turned edge can let a thread of light through.
  const openedRef = useRef(false);
  if (!visible && opensMs > 0) openedRef.current = true;

  if (!mounted) return null;

  const drawing = {
    clock,
    opens,
    // Android fades every image in for 300 ms unless told not to.
    pin: <Image source={pinSource} resizeMode="contain" fadeDuration={0} onLoadEnd={onPinLoad} style={styles.pin} />,
    name: (width: number) => <Image source={wordmarkSource} fadeDuration={0} resizeMode="contain" style={{ width, height: (width * 52) / 220 }} />,
    tagline: (
      <View style={styles.taglineBox}>
        <Text style={styles.tagline}>{tagline}</Text>
      </View>
    ),
  };

  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      // Fading, the pieces under the others would show through.
      needsOffscreenAlphaCompositing={calmed}
      style={[StyleSheet.absoluteFill, styles.overlay, { opacity: overlay, backgroundColor: openedRef.current ? 'transparent' : OPENING_BACKGROUND }]}
      accessibilityLabel={t('splash.loading_a11y', { defaultValue: 'TriciGo cargando' })}
      testID="opening"
    >
      <View style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {!moves ? (
          <>
            <View style={openingStyles.stage}>
              {drawing.pin}
              <Animated.View style={[styles.stillName, { opacity: appears }]}>{drawing.name(220)}</Animated.View>
            </View>
            {drawing.tagline}
          </>
        ) : hops ? <OpeningHops {...drawing} vehicles={hops} /> : <OpeningBolt {...drawing} halves={level === 'full'} />}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { zIndex: 10000, overflow: 'hidden' },
  pin: { width: PIN, height: PIN },
  stillName: { position: 'absolute', top: '50%', marginTop: PIN / 2 + 8 },
  taglineBox: { position: 'absolute', bottom: 48, left: 0, right: 0, alignItems: 'center' },
  tagline: { color: 'rgba(255,255,255,0.65)', fontSize: 12, letterSpacing: 4, fontWeight: '600', textTransform: 'uppercase' },
});
