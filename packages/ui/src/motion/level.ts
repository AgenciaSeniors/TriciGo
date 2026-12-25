import type { MotionLevel } from '@tricigo/theme';

/** What the app knows about the phone, from expo-device. */
export interface MotionDevice {
  /** Platform.OS */
  os: string;
  /** Device.totalMemory, in bytes. */
  totalMemory: number | null;
  /** Device.platformApiLevel (Android). */
  apiLevel: number | null;
  /** Device.deviceYearClass: the year of the model on iPhone. */
  yearClass: number | null;
}

const GB = 1024 ** 3;
// Android reports the memory left after the kernel and the GPU take theirs: a
// "4 GB" phone says about 3.6 and a "2 GB" one about 1.9.
const FULL_FROM = 3.3 * GB;
const SIMPLE_FROM = 1.7 * GB;
/** Android 8.1 and older. */
const LAST_OLD_ANDROID = 27;
/** iPhone 8, X and older. */
const LAST_OLD_IPHONE_YEAR = 2017;

/** Openings in a row that have to stutter before the phone goes one level down. */
export const SLOW_OPENINGS_TO_LOWER = 2;

export function deviceMotionLevel(device: MotionDevice): MotionLevel {
  if (device.os === 'ios') {
    // Android's year class is worked out from the memory and stops at 2016, so
    // the year only says something on iPhone. No year: a model newer than this build.
    return device.yearClass !== null && device.yearClass <= LAST_OLD_IPHONE_YEAR ? 'simple' : 'full';
  }
  if (device.apiLevel !== null && device.apiLevel <= LAST_OLD_ANDROID) return 'basic';
  if (device.totalMemory === null) return 'simple';
  if (device.totalMemory >= FULL_FROM) return 'full';
  return device.totalMemory >= SIMPLE_FROM ? 'simple' : 'basic';
}

export function resolveMotionLevel(input: {
  deviceLevel: MotionLevel;
  /** null: the phone has not answered yet. */
  reduceMotion: boolean | null;
  /** Openings in a row that stuttered, up to now. */
  slowOpenings: number;
}): MotionLevel {
  if (input.reduceMotion !== false) return 'basic';
  if (input.slowOpenings < SLOW_OPENINGS_TO_LOWER) return input.deviceLevel;
  return input.deviceLevel === 'full' ? 'simple' : 'basic';
}

/** Longer than this and the eye sees the frame: 20 per second. */
const LONG_FRAME_MS = 50;
const MIN_FRAMES = 4;
const LONG_SHARE = 0.25;

/**
 * Whether the opening stuttered, from the time between its frames on the
 * interface thread. A single long frame is the app loading, not a slow phone.
 */
export function openingWasSlow(frameGapsMs: readonly number[]): boolean {
  const long = frameGapsMs.filter((ms) => ms > LONG_FRAME_MS);
  if (frameGapsMs.length < MIN_FRAMES || long.length < 2) return false;
  const total = frameGapsMs.reduce((sum, ms) => sum + ms, 0);
  return long.reduce((sum, ms) => sum + ms, 0) / total >= LONG_SHARE;
}
