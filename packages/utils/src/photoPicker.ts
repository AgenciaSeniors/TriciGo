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
 * The codes of the photo and document errors of expo-image-picker, expo-document-picker and
 * expo-image-manipulator 55, which expo derives from the names of their native exceptions.
 */
const LOGGABLE_PICK_CODES: readonly unknown[] = [
  ...UNREADABLE_PHOTO_CODES,
  'ERR_FAILED_TO_PICK_MEDIA',
  'ERR_FAILED_TO_CREATE_FILE',
  'ERR_FAILED_TO_WRITE_FILE',
  'ERR_FAILED_TO_WRITE_IMAGE',
  'ERR_MISSING_CAMERA_PERMISSION',
  'ERR_MISSING_PHOTO_LIBRARY_PERMISSION',
  'ERR_USER_REJECTED_PERMISSIONS',
  'ERR_MISSING_CURRENT_VIEW_CONTROLLER',
  'ERR_MISSING_VIEW_CONTROLLER',
  'ERR_FAILED_TO_READ_DOCUMENT',
  'ERR_INVALID_FILE',
  'ERR_PICKING_IN_PROGRESS',
  'ERR_IMAGE_LOADING_FAILED',
  'ERR_IMAGE_WRITE_FAILED',
];

/**
 * What to log of a picker error: its code when it is one of LOGGABLE_PICK_CODES, else 'unknown'.
 * Never its message: on Android it names the file, and Sentry keeps what goes to the console as
 * breadcrumbs.
 */
export function pickErrorCode(err: unknown): string {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' && LOGGABLE_PICK_CODES.includes(code) ? code : 'unknown';
}
