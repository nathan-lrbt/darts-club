/**
 * Reads QR codes from a playing <video>: the browser's BarcodeDetector where it exists
 * (Chrome, Android), otherwise the ZXing decoder (Safari, Firefox), loaded only then.
 * Returns a function that stops reading.
 */
export type StopReading = () => void;

interface DetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
interface DetectorClass {
  new (options: { formats: string[] }): DetectorLike;
  getSupportedFormats(): Promise<string[]>;
}

export const SCAN_INTERVAL_MS = 200;

async function nativeDetector(): Promise<DetectorLike | null> {
  const Detector = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const formats = await Detector.getSupportedFormats();
    return formats.includes('qr_code') ? new Detector({ formats: ['qr_code'] }) : null;
  } catch {
    return null;
  }
}

export async function readQrCodes(
  video: HTMLVideoElement,
  onText: (text: string) => void,
): Promise<StopReading> {
  const detector = await nativeDetector();
  if (detector) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) return;
      try {
        const [code] = await detector.detect(video);
        if (code && !stopped) onText(code.rawValue);
      } catch {
        // A frame that cannot be read yet (video still starting): try the next one.
      }
      if (!stopped) timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
  const { BrowserQRCodeReader } = await import('@zxing/browser');
  const controls = await new BrowserQRCodeReader().decodeFromVideoElement(video, (result) => {
    if (result) onText(result.getText());
  });
  return () => controls.stop();
}
