import { Animated } from 'react-native';
import { getMotionLevel } from './motionStore';
import { startsMoving, stopsMoving, type Moving } from './moving';

const isBasic = () => getMotionLevel() === 'basic';

/** What Animated.parallel, sequence and loop also ask of the animations they are given. */
interface Animation extends Animated.CompositeAnimation {
  start(callback?: Animated.EndCallback, isLooping?: boolean): void;
  _startNativeLoop?(iterations?: number): void;
  _isUsingNativeDriver?(): boolean;
}

/**
 * An animation that asks for the level when it starts, and that goes to its end
 * if the level drops to basic on the way. Whoever waits for it hears that it
 * finished: a notice closes, the next step of a sequence starts (and jumps too).
 *
 * @param make the animation of React Native, made only if it has to run
 * @param place puts what it moves where it ends; `cut` if it was on its way
 * @param moves it is about to move again
 */
function calmable(
  make: () => Animated.CompositeAnimation,
  place: (cut: boolean) => void,
  moves: () => void = () => {},
): Animated.CompositeAnimation {
  let made: Animation | undefined;
  const real = () => (made ??= make() as Animation);
  let running: Moving | undefined;
  const animation: Animation = {
    start(callback, isLooping) {
      if (isBasic()) {
        place(false);
        callback?.({ finished: true });
        return;
      }
      moves();
      let over = false;
      const leave = () => {
        over = true;
        stopsMoving(it);
        if (running === it) running = undefined;
      };
      const it: Moving = {
        calm() {
          // First out of the way: stopping it reports an animation cut short.
          leave();
          real().stop();
          place(true);
          callback?.({ finished: true });
        },
      };
      running = it;
      startsMoving(it);
      real().start((result) => {
        if (over) return;
        leave();
        callback?.(result);
      }, isLooping);
    },
    stop() {
      made?.stop();
      if (running) stopsMoving(running);
      running = undefined;
    },
    reset() { made?.reset(); },
    _startNativeLoop(iterations) { real()._startNativeLoop?.(iterations); },
    _isUsingNativeDriver: () => real()._isUsingNativeDriver?.() ?? false,
  };
  return animation;
}

type Value = Animated.Value | Animated.ValueXY;

/** Where the last jump of each value left it, until something moves it again. */
const ends = new WeakMap<Value, { toValue: unknown }>();
const forget = (value: Value) => { ends.delete(value); };

/**
 * The end of an animation without the way there. A native one that is cut
 * answers a moment later with the value it had, and React Native draws with
 * that (0.83, Animation.js, startAnimatingNode). So the end goes in at once,
 * and again when the native side has answered.
 */
function jump(value: Value, toValue: unknown, cut: boolean): void {
  ends.set(value, { toValue });
  const put = () => {
    const end = ends.get(value);
    if (end) (value as Animated.Value).setValue(end.toValue as number);
  };
  if (cut) value.stopAnimation(put);
  else value.stopAnimation();
  put();
}

const timing: typeof Animated.timing = (value, config) =>
  calmable(() => Animated.timing(value, config), (cut) => jump(value, config.toValue, cut), () => forget(value));

const spring: typeof Animated.spring = (value, config) =>
  calmable(() => Animated.spring(value, config), (cut) => jump(value, config.toValue, cut), () => forget(value));

const delay: typeof Animated.delay = (ms) => calmable(() => Animated.delay(ms), () => {});

/** The wait of a turn in a cascade. Only the full level has cascades. */
const turn = (ms: number): Animated.CompositeAnimation => {
  const wait = delay(ms) as Animation;
  return {
    ...wait,
    start(callback?: Animated.EndCallback, isLooping?: boolean) {
      if (getMotionLevel() === 'full') wait.start(callback, isLooping);
      else callback?.({ finished: true });
    },
  };
};

const stagger: typeof Animated.stagger = (ms, animations) =>
  Animated.parallel(animations.map((animation, i) => (i === 0 ? animation : Animated.sequence([turn(ms * i), animation]))));

const loop: typeof Animated.loop = (animation, config) => {
  let made: Animated.CompositeAnimation | undefined;
  const it: Moving = {
    calm() {
      stopsMoving(it);
      made?.stop();
      // Back to the value it was made with: where a phone that never moved has it.
      made?.reset();
    },
  };
  return {
    start(callback) {
      if (isBasic()) return;
      made ??= Animated.loop(animation, config);
      startsMoving(it);
      made.start((result) => {
        stopsMoving(it);
        callback?.(result);
      });
    },
    stop() {
      stopsMoving(it);
      made?.stop();
    },
    reset() { made?.reset(); },
  };
};

/**
 * Animated.timing, spring, delay, stagger and loop for movement that decorates.
 * At the basic level ("reduce motion", or a phone that cannot take it) they go
 * straight to the end and tell whoever waits; a loop does not run. What is on
 * its way when the person turns "reduce motion" on does the same, and a loop
 * goes back to where it started. At the simple level a stagger starts
 * everything at once.
 *
 * Use it for everything the apps move, instead of Animated: a test in @tricigo/utils
 * fails with a direct call (motionGuard.test.ts). What informs keeps Animated
 * and its line in that test: the time bar of an offer, the hold of the SOS
 * button, the search that goes on.
 *
 * What repeats is a loop. An animation that starts itself again when it ends
 * would end at once, forever: `Motion.loop(Animated.sequence([...]))`.
 */
export const Motion = { timing, spring, delay, stagger, loop };
