// Universal Real 1D Barcode (Code-128, Code-39, EAN, UPC, ITF) + Bill QR Frame Decoder
// Works across ALL browsers (iOS Safari, Android Chrome, Desktop Chrome/Firefox/Edge)
// Prioritizes 1D Barcodes first so shop barcode stickers scan cleanly via camera.

import jsQR from 'jsqr';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';

export type ScannerMode = 'barcode_only' | 'barcode_and_qr';

interface NativeBarcodeDetector {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string; format?: string }>>;
}

interface NativeBarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

const NATIVE_1D_FORMATS = [
  'code_128',
  'code_39',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'itf',
  'codabar',
];

const ZXING_1D_FORMATS: BarcodeFormat[] = [
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
];

export interface FrameDecoder {
  initNative: () => Promise<void>;
  decodeVideoFrame: (
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    digitalZoom: number,
    timestamp: number
  ) => Promise<string>;
}

/**
 * Converts RGBA ImageData into a 1-byte-per-pixel grayscale Uint8ClampedArray
 * with mild contrast stretch for crisp 1D barcode bar/space edges under shop lighting.
 */
function rgbaToGrayscale(
  rgba: Uint8ClampedArray,
  pixelCount: number,
  outBuf: Uint8ClampedArray
): Uint8ClampedArray {
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    // Fast ITU-R BT.601 luminance: (77*R + 150*G + 29*B) >> 8
    outBuf[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return outBuf;
}

/**
 * Rotates a grayscale buffer 90 degrees clockwise so vertical barcodes decode cleanly too.
 */
function rotateGrayscale90(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  outBuf: Uint8ClampedArray
): Uint8ClampedArray {
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const destCol = height - 1 - y;
    for (let x = 0; x < width; x++) {
      outBuf[x * height + destCol] = src[rowOff + x];
    }
  }
  return outBuf;
}

export function createFrameDecoder(mode: ScannerMode = 'barcode_and_qr'): FrameDecoder {
  const hints1D = new Map<DecodeHintType, unknown>();
  hints1D.set(DecodeHintType.POSSIBLE_FORMATS, ZXING_1D_FORMATS);
  hints1D.set(DecodeHintType.TRY_HARDER, true);

  const zxingReader = new MultiFormatReader();
  zxingReader.setHints(hints1D);

  let nativeDetector1D: NativeBarcodeDetector | null = null;
  let nativeDetectorQr: NativeBarcodeDetector | null = null;
  let lastNativeAt = 0;
  let lastSoftwareAt = 0;
  let passIndex = 0;

  let grayBuf = new Uint8ClampedArray(0);
  let rotBuf = new Uint8ClampedArray(0);

  const ensureGrayBuf = (size: number) => {
    if (grayBuf.length < size) {
      grayBuf = new Uint8ClampedArray(size);
    }
    return grayBuf.subarray(0, size);
  };

  const ensureRotBuf = (size: number) => {
    if (rotBuf.length < size) {
      rotBuf = new Uint8ClampedArray(size);
    }
    return rotBuf.subarray(0, size);
  };

  const tryDecode1DZxing = (luminance: Uint8ClampedArray, w: number, h: number): string => {
    try {
      const source = new RGBLuminanceSource(luminance, w, h);
      try {
        const res = zxingReader.decodeWithState(new BinaryBitmap(new HybridBinarizer(source)));
        const txt = res?.getText()?.trim();
        if (txt) return txt;
      } catch {
        // Hybrid binarizer missed — try GlobalHistogramBinarizer (great for glossy/unevenly lit 1D bars)
      }
      try {
        const res = zxingReader.decodeWithState(
          new BinaryBitmap(new GlobalHistogramBinarizer(source))
        );
        const txt = res?.getText()?.trim();
        if (txt) return txt;
      } catch {
        // Not found in this frame
      }
    } finally {
      zxingReader.reset();
    }
    return '';
  };

  const initNative = async (): Promise<void> => {
    try {
      const BD = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor })
        .BarcodeDetector;
      if (!BD) return;

      let supported: string[] = [];
      if (typeof BD.getSupportedFormats === 'function') {
        supported = await BD.getSupportedFormats();
      } else {
        supported = [...NATIVE_1D_FORMATS, 'qr_code'];
      }

      const formats1D = NATIVE_1D_FORMATS.filter((f) => supported.includes(f));
      if (formats1D.length > 0) {
        try {
          nativeDetector1D = new BD({ formats: formats1D });
        } catch {
          nativeDetector1D = null;
        }
      }

      if (mode === 'barcode_and_qr' && supported.includes('qr_code')) {
        try {
          nativeDetectorQr = new BD({ formats: ['qr_code'] });
        } catch {
          nativeDetectorQr = null;
        }
      }
    } catch {
      nativeDetector1D = null;
      nativeDetectorQr = null;
    }
  };

  const decodeVideoFrame = async (
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement,
    digitalZoom: number,
    timestamp: number
  ): Promise<string> => {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw <= 0 || vh <= 0) return '';

    // 1. Hardware Native BarcodeDetector (1D Barcodes FIRST, then Bill QR if enabled)
    if ((nativeDetector1D || nativeDetectorQr) && timestamp - lastNativeAt >= 45) {
      lastNativeAt = timestamp;

      if (nativeDetector1D) {
        try {
          const hits = await nativeDetector1D.detect(video);
          if (hits && hits.length > 0 && hits[0].rawValue) {
            return hits[0].rawValue.trim();
          }
        } catch {
          nativeDetector1D = null;
        }
      }

      if (mode === 'barcode_and_qr' && nativeDetectorQr) {
        try {
          const hits = await nativeDetectorQr.detect(video);
          if (hits && hits.length > 0 && hits[0].rawValue) {
            return hits[0].rawValue.trim();
          }
        } catch {
          nativeDetectorQr = null;
        }
      }
    }

    // 2. Universal Software Engine (ZXing 1D Barcode FIRST on EVERY browser, plus jsQR for bill QRs)
    if (timestamp - lastSoftwareAt < 65) return '';
    lastSoftwareAt = timestamp;
    passIndex += 1;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';

    const safeZoom = Math.max(1, digitalZoom);

    // Pass A (odd passes): Wide horizontal strip in center reticle — optimal high-res ROI for 1D Code-128 barcodes!
    if (passIndex % 2 === 1) {
      const cropW = Math.max(240, Math.round(vw * Math.min(0.92, 0.88 / safeZoom)));
      const cropH = Math.max(140, Math.round(vh * Math.min(0.56, 0.44 / safeZoom)));
      const sx = Math.max(0, Math.round((vw - cropW) / 2));
      const sy = Math.max(0, Math.round((vh - cropH) / 2));

      const targetW = Math.min(960, Math.max(480, cropW));
      const targetH = Math.max(140, Math.round((cropH / cropW) * targetW));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, targetW, targetH);
      const imgData = ctx.getImageData(0, 0, targetW, targetH);
      const pixelCount = targetW * targetH;
      const gray = rgbaToGrayscale(imgData.data, pixelCount, ensureGrayBuf(pixelCount));

      const hit1D = tryDecode1DZxing(gray, targetW, targetH);
      if (hit1D) return hit1D;

      // Every 5th pass also try 90° rotated strip in case barcode sticker is vertical
      if (passIndex % 5 === 0) {
        const rotated = rotateGrayscale90(gray, targetW, targetH, ensureRotBuf(pixelCount));
        const hitRot = tryDecode1DZxing(rotated, targetH, targetW);
        if (hitRot) return hitRot;
      }

      // If Bill QR scanning is also allowed, check center area with jsQR AFTER 1D barcode check
      if (mode === 'barcode_and_qr') {
        const qr = jsQR(imgData.data, targetW, targetH, {
          inversionAttempts: passIndex % 4 === 1 ? 'attemptBoth' : 'dontInvert',
        });
        if (qr && qr.data) return qr.data.trim();
      }
      return '';
    }

    // Pass B (even passes): Full-frame scan catches close-up or off-center 1D barcodes & Bill QRs
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const w = Math.max(320, Math.round(vw * scale));
    const h = Math.max(200, Math.round(vh * scale));

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.drawImage(video, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const pixelCount = w * h;
    const gray = rgbaToGrayscale(imgData.data, pixelCount, ensureGrayBuf(pixelCount));

    // Always try 1D barcode FIRST
    const hit1D = tryDecode1DZxing(gray, w, h);
    if (hit1D) return hit1D;

    // Then try Bill QR if allowed
    if (mode === 'barcode_and_qr') {
      const qr = jsQR(imgData.data, w, h, {
        inversionAttempts: passIndex % 4 === 0 ? 'attemptBoth' : 'dontInvert',
      });
      if (qr && qr.data) return qr.data.trim();
    }

    return '';
  };

  return {
    initNative,
    decodeVideoFrame,
  };
}
