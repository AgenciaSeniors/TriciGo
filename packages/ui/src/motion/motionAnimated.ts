import { Animated } from 'react-native';
import { getMotionLevel } from './motionStore';

type Config = { toValue: unknown };

/** The end of an animation without the way there: the value is set and whoever waits is told. */
function jump(value: Animated.Value | Animated.ValueXY, toValue: unknown): Animated.CompositeAnimation {
  const animation = {
    start(callback?: Animated.EndCallback) {
      value.stopAnimation();
      (value as Animated.Value).setValue(toValue as number);
      callback?.({ finished: true });
    },
    stop() {},
    reset() {},
    // What Animated.parallel, sequence and loop ask of the animations they are given.
    _startNativeLoop() {},
    _isUsingNativeDriver: () => false,
  };
  return animation as Animated.CompositeAnimation;
}

const still: Animated.CompositeAnimation = { start() {}, stop() {}, reset() {} };

const isBasic = () => getMotionLevel() === 'basic';

/**
 * Animated.timing, spring, stagger and loop for movement that decorates. At the
 * basic level ("reduce motion", or a phone that cannot take it) the first three
 * go straight to the end and tell whoever waits; a loop does not run.
 *
 * Use it for everything the apps move, instead of Animated: a test in @tricigo/utils
 * fails with a direct call (motionGuard.test.ts). What informs keeps Animated
 * and its line in that test: the time bar of an offer, the hold of the SOS
 * button, the search that goes on.
 *
 * An animation that starts itself again when it ends has to check
 * useMotionLevel() first: here it would end at once, forever.
 */
export const Motion = {
  timing: ((value, config) => (isBasic() ? jump(value, (config as Config).toValue) : Animated.timing(value, config))) as typeof Animated.timing,
  spring: ((value, config) => (isBasic() ? jump(value, (config as Config).toValue) : Animated.spring(value, config))) as typeof Animated.spring,
  stagger: ((ms, animations) => (isBasic() ? Animated.parallel(animations) : Animated.stagger(ms, animations))) as typeof Animated.stagger,
  loop: ((animation, config) => (isBasic() ? still : Animated.loop(animation, config))) as typeof Animated.loop,
};
