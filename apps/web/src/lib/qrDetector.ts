/**
 * Reads QR codes from a live <video> (TG-18, point 5: the web's gift scanner).
 *
 * The browser's own BarcodeDetector is used when it can read QR codes: Chrome
 * on Android and on macOS have it. Safari on iPhone and Chrome on Windows do
 * not, so there the `barcode-detector` ponyfill (ZXing compiled to
 * WebAssembly) is loaded on demand, in its own chunk, only for those browsers.
 *
 * Tests replace this module: jsdom has no camera and no decoder.
 */

export interface QrDetector {
  /** The text of every QR code visible in the current frame. */
  detect(source: HTMLVideoElement): Promise<string[]>;
}

interface NativeBarcode {
  rawValue: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<NativeBarcode[]>;
}

interface NativeBarcodeDetectorClass {
  new (options: { formats: string[] }): NativeBarcodeDetector;
  getSupportedFormats(): Promise<string[]>;
}

function wrap(detector: NativeBarcodeDetector): QrDetector {
  return {
    async detect(source) {
      const found = await detector.detect(source);
      return found.map((b) => b.rawValue).filter((v): v is string => typeof v === 'string' && v.length > 0);
    },
  };
}

async function nativeDetector(): Promise<QrDetector | null> {
  const Native = (globalThis as { BarcodeDetector?: NativeBarcodeDetectorClass }).BarcodeDetector;
  if (typeof Native !== 'function') return null;
  try {
    const formats = await Native.getSupportedFormats();
    if (!formats.includes('qr_code')) return null;
    return wrap(new Native({ formats: ['qr_code'] }));
  } catch {
    return null;
  }
}

/**
 * A QR reader for this browser, or null when it cannot read QR codes at all
 * (the page then offers typing the code).
 */
export async function createQrDetector(): Promise<QrDetector | null> {
  const native = await nativeDetector();
  if (native) return native;
  try {
    const { createZxingQrDetector } = await import('./zxingQrDetector');
    return wrap(await createZxingQrDetector());
  } catch {
    return null;
  }
}
