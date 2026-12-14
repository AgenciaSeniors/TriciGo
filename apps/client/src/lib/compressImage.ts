// ============================================================
// Image compression helper (client app)
//
// Why: Cuba's connectivity is slow/unreliable. Original gallery/camera
// photos are 3–12 MP (1.5–5 MB). Uploading several of them over an
// edge/3G link routinely times out. For dispute evidence (human visual
// review only) a 1600px-max JPEG at quality 0.7 is plenty and typically
// lands at ~150–400 KB — a large reduction.
//
// Mirror of apps/driver/src/lib/compressDocument.ts (per-app on purpose:
// it depends on expo-image-manipulator / expo-file-system, which are RN-only
// and must not become deps of the shared, web-consumed @tricigo/utils).
// ============================================================

import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';

export interface CompressResult {
  /** URI of the (possibly compressed) image ready to upload. */
  uri: string;
  /** Original byte size. 0 if it couldn't be measured. */
  originalBytes: number;
  /** Final byte size. 0 if it couldn't be measured. */
  compressedBytes: number;
  /** Whether compression actually ran. */
  wasCompressed: boolean;
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.7;

const PENDING_UPLOAD_MAX_AGE_SECONDS = 24 * 60 * 60;
let uploadSequence = 0;
// Form fields and recovery can hold these for longer than the cleanup age.
// Keep every file retained by this process until the session ends.
const sessionPendingUploads = new Set<string>();

/** Best-effort housekeeping, deliberately not awaited by compression. */
async function cleanPendingUploads(directory: string, currentUri: string): Promise<void> {
  try {
    const cutoff = Date.now() / 1000 - PENDING_UPLOAD_MAX_AGE_SECONDS;
    const names = await FileSystem.readDirectoryAsync(directory);
    for (const name of names) {
      const uri = directory + name;
      if (uri === currentUri || sessionPendingUploads.has(uri)) continue;
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (
          info.exists && !info.isDirectory && info.modificationTime < cutoff &&
          !sessionPendingUploads.has(uri)
        ) {
          await FileSystem.deleteAsync(uri, { idempotent: true });
        }
      } catch {
        // A missing or busy entry must not prevent cleaning the others.
      }
    }
  } catch {
    // The directory may not exist yet, or the disk may be unavailable.
  }
}

function startPendingUploadCleanup(currentUri: string): void {
  if (Platform.OS !== 'web' && FileSystem.documentDirectory) {
    void cleanPendingUploads(`${FileSystem.documentDirectory}pending-uploads/`, currentUri);
  }
}

/**
 * Android may evict cache while the user fills the form. Keep uploads in documents.
 * Picker originals remain readable for recovery; only our derived output may move.
 */
async function retainPendingUpload(uri: string, moveDerived = false): Promise<string> {
  if (
    Platform.OS === 'web' || !FileSystem.documentDirectory || !FileSystem.cacheDirectory ||
    !uri.startsWith(FileSystem.cacheDirectory)
  ) return uri;
  try {
    const directory = `${FileSystem.documentDirectory}pending-uploads/`;
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    // Preserve the extension, with a fresh name even for simultaneous picks of the same photo.
    const extension = /\.[a-z0-9]{1,10}$/i.exec(uri)?.[0] ?? '';
    const target = `${directory}${Date.now()}-${uploadSequence++}-${Math.random().toString(36).slice(2)}${extension}`;
    // Register before the async write so concurrent housekeeping cannot collect it.
    sessionPendingUploads.add(target);
    try {
      if (moveDerived) await FileSystem.moveAsync({ from: uri, to: target });
      else await FileSystem.copyAsync({ from: uri, to: target });
      return target;
    } catch {
      sessionPendingUploads.delete(target);
      return uri;
    }
  } catch {
    // Keeping cache is better than blocking the upload if the disk is full.
    return uri;
  }
}

async function getFileSize(uri: string): Promise<number> {
  try {
    if (Platform.OS === 'web') {
      const res = await fetch(uri);
      const blob = await res.blob();
      return blob.size;
    }
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists && 'size' in info ? (info.size ?? 0) : 0;
  } catch {
    return 0;
  }
}

/**
 * Compress an image before upload. Always emits JPEG, which also normalizes
 * iOS HEIC/HEIF inputs (so the declared upload MIME matches the bytes).
 * Best-effort: on any error returns the original URI so the upload can still
 * proceed rather than blocking the user.
 */
export async function compressImage(uri: string): Promise<CompressResult> {
  startPendingUploadCleanup(uri);
  const originalBytes = await getFileSize(uri);
  try {
    const manipulated = await ImageManipulator.manipulateAsync(
      uri,
      [{ resize: { width: MAX_DIMENSION } }],
      { compress: JPEG_QUALITY, format: ImageManipulator.SaveFormat.JPEG },
    );
    const compressedBytes = await getFileSize(manipulated.uri);
    if (compressedBytes > 0 && originalBytes > 0 && compressedBytes >= originalBytes) {
      return {
        uri: await retainPendingUpload(uri),
        originalBytes,
        compressedBytes: originalBytes,
        wasCompressed: false,
      };
    }
    return { uri: await retainPendingUpload(manipulated.uri, manipulated.uri !== uri), originalBytes, compressedBytes, wasCompressed: true };
  } catch {
    return {
      uri: await retainPendingUpload(uri),
      originalBytes,
      compressedBytes: originalBytes,
      wasCompressed: false,
    };
  }
}

/**
 * Downscale a just-picked image to a safe max dimension BEFORE it enters the
 * interactive crop UI (AvatarCropModal).
 *
 * Why: the crop modal renders the source full-res in an `Animated.Image` AND
 * runs a second crop-manipulate on it. Feeding a 12–108 MP original decodes a
 * 48–430 MB ARGB bitmap and OOM-kills the app on low-RAM Android — the app
 * "se bloquea y regresa atrás" (a native kill a JS try/catch can't catch).
 * Capping the longest side to 1600px first bounds the interactive peak memory.
 *
 * Returns the resized dimensions so the crop geometry (which maps display px →
 * original px) stays correct. Best-effort: on any failure or an
 * already-small image, returns the original uri + given dimensions.
 */
export async function resizeImageForCrop(
  uri: string,
  width: number,
  height: number,
): Promise<{ uri: string; width: number; height: number }> {
  if (Math.max(width, height) <= MAX_DIMENSION) return { uri, width, height };
  try {
    // Cap the LONGEST side regardless of orientation (manipulator keeps aspect).
    const action =
      width >= height
        ? { resize: { width: MAX_DIMENSION } }
        : { resize: { height: MAX_DIMENSION } };
    const out = await ImageManipulator.manipulateAsync(uri, [action], {
      compress: JPEG_QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    return { uri: out.uri, width: out.width, height: out.height };
  } catch {
    return { uri, width, height };
  }
}
