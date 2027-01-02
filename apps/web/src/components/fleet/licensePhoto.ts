// The photo of a licence, before it is uploaded: a 1600 px JPEG, the one the
// apps send (compressImage), because a photo of 3 to 12 MP takes minutes on a
// Cuban 3G line. What the browser cannot open (HEIC outside Safari) goes as it
// is when storage-upload takes its type, and is refused here when it does not.

const MAX_SIDE = 1600;
const QUALITY = 0.7;
/** The images of ALLOWED_MIME['driver-documents'] (supabase/functions/storage-upload). */
const ACCEPTED = /^image\/(jpe?g|png|webp|heic|heif)$/i;

export interface LicensePhoto {
  file: Blob;
  /** The name of the stored file. */
  file_name: string;
  mime_type: string;
}

/** Null when it is not a photo that can be sent. */
export async function readLicensePhoto(picked: File): Promise<LicensePhoto | null> {
  try {
    const bitmap = await createImageBitmap(picked);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const file = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', QUALITY); });
    if (!file) throw new Error('The browser did not make the JPEG');
    return { file, file_name: 'license.jpg', mime_type: 'image/jpeg' };
  } catch {
    if (!ACCEPTED.test(picked.type)) return null;
    return { file: picked, file_name: `license.${picked.type.split('/')[1]!.toLowerCase().replace('jpeg', 'jpg')}`, mime_type: picked.type };
  }
}
