import { describe, expect, it } from 'vitest';
import { isUnreadablePickedPhoto, pickErrorCode } from '../photoPicker';

// The error expo-image-picker 55 throws on iOS when the photo is in iCloud and the phone
// cannot download it, as Sentry recorded it (TRICIGO-MOBILE-14).
function iCloudError(): Error {
  const err = new Error(
    'Failed to read picked image\n→ Caused by: No se puede cargar una representación del tipo public.jpeg',
  );
  (err as Error & { code: string }).code = 'ERR_FAILED_TO_READ_IMAGE';
  return err;
}

describe('isUnreadablePickedPhoto', () => {
  it('recognizes the iCloud photo error by its code', () => {
    expect(isUnreadablePickedPhoto(iCloudError())).toBe(true);
    expect(isUnreadablePickedPhoto({ code: 'ERR_FAILED_TO_READ_IMAGE_DATA', message: '' })).toBe(true);
  });

  // CompressionImageExporter.kt and ImageExporter.kt throw FailedToReadFileException. On Android the
  // message starts with the call that was rejected, so only the code tells this error apart.
  it('recognizes a photo Android cannot read by its code', () => {
    expect(
      isUnreadablePickedPhoto({
        code: 'ERR_FAILED_TO_READ_FILE',
        message:
          "Call to function 'ExponentImagePicker.launchImageLibraryAsync' has been rejected.\n→ Caused by: Failed to read a file 'file:///cache/photo.jpg",
      }),
    ).toBe(true);
  });

  it('recognizes it by its message when the code is missing', () => {
    expect(isUnreadablePickedPhoto(new Error('Failed to read picked image'))).toBe(true);
    expect(isUnreadablePickedPhoto(new Error('Failed to read data from a file'))).toBe(true);
  });

  it('does not take other picker or app errors for it', () => {
    expect(isUnreadablePickedPhoto(new Error('Missing camera or camera roll permission'))).toBe(false);
    expect(isUnreadablePickedPhoto({ code: 'ERR_FAILED_TO_PICK_MEDIA', message: 'Failed to parse PhotoPicker result' })).toBe(false);
    expect(isUnreadablePickedPhoto(new Error('Upload timeout after 100s'))).toBe(false);
    expect(isUnreadablePickedPhoto(new Error('The picker said: Failed to read picked image'))).toBe(false);
  });

  it('does not throw on values that are not errors', () => {
    expect(isUnreadablePickedPhoto(undefined)).toBe(false);
    expect(isUnreadablePickedPhoto(null)).toBe(false);
    expect(isUnreadablePickedPhoto('Failed to read picked image')).toBe(false);
    expect(isUnreadablePickedPhoto({ code: 42 })).toBe(false);
  });
});

describe('pickErrorCode', () => {
  it('gives the native code', () => {
    expect(pickErrorCode(iCloudError())).toBe('ERR_FAILED_TO_READ_IMAGE');
    expect(pickErrorCode({ code: 'ERR_FAILED_TO_READ_DOCUMENT' })).toBe('ERR_FAILED_TO_READ_DOCUMENT');
  });

  it('never gives free text, which can name the file', () => {
    expect(pickErrorCode(new Error("Failed to read a file 'file:///cache/photo.jpg"))).toBe('unknown');
    expect(pickErrorCode({ code: 'file:///cache/photo.jpg' })).toBe('unknown');
    expect(pickErrorCode({ code: 'ERR_CARNET_ANA' })).toBe('unknown'); // looks like a code, but no picker has it
    expect(pickErrorCode({ code: 42 })).toBe('unknown');
    expect(pickErrorCode('file:///cache/photo.jpg')).toBe('unknown');
    expect(pickErrorCode(null)).toBe('unknown');
  });
});
