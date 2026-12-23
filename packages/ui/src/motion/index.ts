export { configureMotion, getMotionLevel, resetMotionForTests, startMotion, useMotion, useMotionLevel } from './motionStore';
export { deviceMotionLevel, openingWasSlow, resolveMotionLevel, SLOW_OPENINGS_TO_LOWER, type MotionDevice } from './level';
export { PressSink, usePressMotion } from './pressMotion';
export { OpeningSplash, type OpeningSplashProps } from './OpeningSplash';
export { useOpeningVisible } from './useOpeningVisible';
export { bootMotion } from './bootMotion';
export { OPENING_CAP_MS, OPENING_EXIT, OPENING_MS } from './openingTimeline';
