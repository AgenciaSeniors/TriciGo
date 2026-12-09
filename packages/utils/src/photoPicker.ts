const UNREADABLE_PHOTO_CODES: readonly unknown[] = [
  'ERR_FAILED_TO_READ_IMAGE',
  'ERR_FAILED_TO_READ_IMAGE_DATA',
  'ERR_FAILED_TO_READ_FILE',
];

/**
 * True when expo-image-picker could not read the photo the person chose.
 *
 * On iPhone this is almost always a photo kept in iCloud that the phone could not download:
 * the picker rejects with "Failed to read picked image", caused by "No se puede cargar una
 * representación del tipo public.jpeg" (Sentry TRICIGO-MOBILE-14: 19 times for one driver
 * on the onboarding documents step, who saw nothing happen and kept trying). The person
 * needs a different answer than for a picker that did not open: download the photo first,
 * or take a new one.
 *
 * Matches the code expo derives from the native exception name (`FailedToReadImageException`
 * → `ERR_FAILED_TO_READ_IMAGE`, and the `…_DATA` variant) or, when the code is missing, the
 * start of its message, which expo-image-picker 55 sets in `ImagePickerExceptions.swift`.
 * Android has its own code for a photo it cannot read (`FailedToReadFileException`).
 */
export function isUnreadablePickedPhoto(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  if (UNREADABLE_PHOTO_CODES.includes(code)) return true;
  return typeof message === 'string' && /^Failed to read (picked image|data from a file)/.test(message);
}

/**
 * What to log of a picker error: its native code, never its message. On Android the message names
 * the file, and Sentry keeps what goes to the console as breadcrumbs.
 */
export function pickErrorCode(err: unknown): string {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^ERR_[A-Z0-9_]+$/.test(code) ? code : 'unknown';
}
