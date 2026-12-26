import { Fragment, useMemo } from 'react';
import { Animated, Image, StyleSheet, View, useWindowDimensions, type ImageSourcePropType } from 'react-native';
import { colors } from '@tricigo/theme';
import { OPENING_BACKGROUND, openingStyles, type OpeningDrawingProps } from './openingDrawing';
import { hopsLayout, hopsTracks, type HopVehicle } from './hopsTimeline';

/** The orange edge of the curtain, seen when it leaves. */
const EDGE = 10;

/** «De salto en salto»: the first opening on a phone. */
export function OpeningHops({ clock, opens, pin, name, tagline, vehicles }: OpeningDrawingProps & { vehicles: Record<HopVehicle, ImageSourcePropType> }) {
  const { width, height } = useWindowDimensions();
  const layout = useMemo(() => hopsLayout(width), [width]);
  const moving = useMemo(() => {
    const { pinTurn, name: appears, ...tracks } = hopsTracks(width, height);
    const at = (name: keyof typeof tracks) => clock.interpolate(tracks[name]);
    return {
      row: at('row'),
      dip: at('dip'),
      pin: [
        { translateY: at('pinY') },
        { rotate: clock.interpolate({ ...pinTurn, outputRange: pinTurn.outputRange.map((v) => `${v}deg`) }) },
        { scale: at('pinScale') },
        { scaleX: at('pinWide') },
        { scaleY: at('pinTall') },
      ],
      name: clock.interpolate(appears),
      nameY: clock.interpolate({ ...appears, outputRange: appears.outputRange.map((v) => 12 * (1 - v)) }),
      curtain: opens.interpolate({ inputRange: [0, 1], outputRange: [0, -(width + EDGE + 1)] }),
    } as const;
  }, [clock, opens, width, height]);

  return (
    <Animated.View testID="opening-curtain" style={[StyleSheet.absoluteFill, styles.curtain, { transform: [{ translateX: moving.curtain }] }]}>
      <View style={styles.edge} />
      {/* Cuts the vehicles that have not come in yet: they would hang over the app. */}
      <View testID="opening-scene" style={[StyleSheet.absoluteFill, styles.scene]}>
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateY: moving.dip }] }]}>
          <Animated.View testID="opening-row" style={[StyleSheet.absoluteFill, { transform: [{ translateX: moving.row }] }]}>
            {(Object.keys(layout.vehicles) as HopVehicle[]).map((vehicle) => {
              const drawn = layout.vehicles[vehicle];
              const size = { width: drawn.width, height: drawn.height };
              const street = drawn.width - 16;
              return (
                <Fragment key={vehicle}>
                  <View style={[styles.fromCentre, styles.street, { marginLeft: drawn.x - street / 2, marginTop: layout.ground + 1, width: street }]} />
                  <Image
                    source={vehicles[vehicle]}
                    fadeDuration={0}
                    resizeMode="contain"
                    style={[styles.fromCentre, size, { marginLeft: drawn.x - drawn.width / 2, marginTop: drawn.y - drawn.height / 2 }]}
                  />
                </Fragment>
              );
            })}
          </Animated.View>
          <View style={openingStyles.stage}>
            <Animated.View style={{ transform: moving.pin }}>{pin}</Animated.View>
          </View>
        </Animated.View>
        <Animated.View style={[styles.name, { opacity: moving.name, transform: [{ translateY: moving.nameY }] }]}>{name(220)}</Animated.View>
        {tagline}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  curtain: { backgroundColor: OPENING_BACKGROUND },
  edge: { position: 'absolute', top: 0, bottom: 0, left: '100%', width: EDGE, backgroundColor: colors.brand.orange },
  scene: { overflow: 'hidden' },
  fromCentre: { position: 'absolute', left: '50%', top: '50%' },
  street: { height: 4, borderRadius: 2, backgroundColor: '#3A3A55' },
  name: { position: 'absolute', top: '50%', marginTop: 108, alignSelf: 'center' },
});
