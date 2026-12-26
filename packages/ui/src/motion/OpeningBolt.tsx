import { useMemo } from 'react';
import { Animated, Dimensions, StyleSheet, View, useWindowDimensions } from 'react-native';
import { colors } from '@tricigo/theme';
import { OPENING_BACKGROUND, openingStyles, type OpeningDrawingProps } from './openingDrawing';
import { openingLayout, openingTracks, type Box } from './openingTimeline';

/** Straight pieces of one colour, from the centre of the turned square they are in. */
const pieces = (boxes: readonly Box[], far: number, colour: string) => boxes.map(({ left, top, ...size }) => (
  <View key={`${colour} ${left} ${top}`} style={{ position: 'absolute', left: far + left, top: far + top, ...size, backgroundColor: colour }} />
));

/**
 * «El rayo abre la pantalla»: the opening of every day.
 *
 * @param halves the screen opens in two. Without them there is only the bolt,
 * over the background of the opening.
 */
export function OpeningBolt({ clock, opens, pin, name, tagline, halves }: OpeningDrawingProps & { halves: boolean }) {
  const { width, height } = useWindowDimensions();
  // Android can leave its own bars out of the height of the window, and the
  // opening is drawn under them: the halves have to cover the whole screen.
  const layout = useMemo(() => openingLayout(width, Math.max(height, Dimensions.get('screen').height)), [width, height]);
  const moving = useMemo(() => {
    const tracks = openingTracks();
    const during = ({ inputRange, outputRange, extrapolate }: (typeof tracks)[keyof typeof tracks], from: number, to: number) => (
      clock.interpolate({ inputRange, outputRange: outputRange.map((v) => from + (to - from) * v), extrapolate })
    );
    const opening = (to: number) => opens.interpolate({ inputRange: [0, 1], outputRange: [0, to] });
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
  }, [clock, opens, layout]);

  const { far } = layout;
  const square = { marginLeft: layout.boltX - far, marginTop: -far, width: 2 * far, height: 2 * far, transform: [{ rotate: `${layout.angle}deg` }] };

  return (
    <>
      <View style={[styles.square, square]} pointerEvents="none">
        {halves ? (
          <Animated.View testID="opening-door-right" style={[StyleSheet.absoluteFill, { transform: [{ translateX: moving.rightHalf }] }]}>
            {pieces(layout.edge, far, colors.brand.orange)}
            {pieces(layout.right, far, OPENING_BACKGROUND)}
          </Animated.View>
        ) : null}
        <Animated.View testID="opening-door-left" style={[StyleSheet.absoluteFill, { transform: [{ translateX: moving.leftHalf }] }]}>
          {halves ? pieces(layout.left, far, OPENING_BACKGROUND) : null}
          {pieces(layout.bolt, far, colors.brand.orange)}
          {/* Uncovers the bolt from top to bottom. It is part of this half: struck or not, it leaves with it. */}
          <Animated.View testID="opening-cover" style={[StyleSheet.absoluteFill, { transform: [{ translateY: moving.coverY }] }]}>
            {pieces([layout.cover], far, OPENING_BACKGROUND)}
          </Animated.View>
        </Animated.View>
      </View>
      <Animated.View style={[openingStyles.stage, { transform: moving.withLeft }]}>
        <Animated.View style={{ transform: [{ translateX: moving.pinX }, { scale: moving.pinScale }] }}>{pin}</Animated.View>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: moving.withRight }]}>
        <View style={openingStyles.stage}>
          <Animated.View
            style={[styles.window, { width: layout.window.width, height: layout.window.height, left: layout.window.x, transform: [{ translateX: moving.windowX }] }]}
          >
            <Animated.View style={{ transform: [{ translateX: moving.nameX }] }}>{name(layout.name.width)}</Animated.View>
          </Animated.View>
        </View>
        {tagline}
      </Animated.View>
    </>
  );
}

const styles = StyleSheet.create({
  /** From the real centre, like the pin and the name. */
  square: { position: 'absolute', left: '50%', top: '50%' },
  window: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
