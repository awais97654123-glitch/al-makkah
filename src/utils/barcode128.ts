// Pure ISO/IEC 15417 Code-128B 1D Barcode Encoder + Sticker Sheet PNG/Print Renderer
// Zero external dependencies — works with ALL standard USB laser/CCD barcode scanners & printers

import type { ShopBarcodeCategory, ShopBarcodeItem } from '../types/pos';
import { formatCurrency } from './validation';

// Standard Code 128 bar/space module width patterns (indices 0..106)
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_CODE_B = 104;
const STOP_CODE = 106;

export interface EncodedBarcode {
  bars: { x: number; w: number }[];
  totalModules: number;
}

/**
 * Encodes an ASCII string (codes 32..126) into ISO/IEC 15417 Code-128B bar rectangles
 * with standard 10-module quiet zones on both sides for instant laser scanner recognition.
 */
export function encodeCode128B(raw: string): EncodedBarcode {
  const clean = raw.trim().replace(/[^\x20-\x7E]/g, '').slice(0, 40) || 'BC-01';
  const codes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i) - 32;
    if (code >= 0 && code <= 94) {
      codes.push(code);
      checksum += code * (i + 1);
    }
  }
  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  const quietZone = 10;
  const bars: { x: number; w: number }[] = [];
  let cursor = quietZone;

  for (const symbol of codes) {
    const pattern = CODE128_PATTERNS[symbol];
    if (!pattern) continue;
    for (let j = 0; j < pattern.length; j++) {
      const width = Number(pattern[j]);
      if (j % 2 === 0) {
        bars.push({ x: cursor, w: width });
      }
      cursor += width;
    }
  }

  return {
    bars,
    totalModules: cursor + quietZone,
  };
}

export const BARCODE_CATEGORY_META: Record<
  ShopBarcodeCategory,
  {
    label: string;
    shortLabel: string;
    prefix: string;
    toneText: string;
    toneBg: string;
  }
> = {
  charging: {
    label: 'Battery Charging',
    shortLabel: 'Charging',
    prefix: 'BC-CHG',
    toneText: 'text-amber-700',
    toneBg: 'bg-amber-50',
  },
  tehzab: {
    label: 'Tehzab / Acid',
    shortLabel: 'Tehzab',
    prefix: 'BC-TZB',
    toneText: 'text-emerald-700',
    toneBg: 'bg-emerald-50',
  },
  terminal: {
    label: 'Terminal',
    shortLabel: 'Terminal',
    prefix: 'BC-TRM',
    toneText: 'text-indigo-700',
    toneBg: 'bg-indigo-50',
  },
  selling: {
    label: 'Battery Sale',
    shortLabel: 'Battery',
    prefix: 'BC-BAT',
    toneText: 'text-blue-700',
    toneBg: 'bg-blue-50',
  },
};

export function suggestBarcodeCode(
  category: ShopBarcodeCategory,
  label: string,
  spec: string,
  existingCodes: string[]
): string {
  const prefix = BARCODE_CATEGORY_META[category].prefix;
  const specToken = spec
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  const labelToken = label
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 6);
  const baseSlug = specToken || labelToken || String(Math.floor(100 + Math.random() * 900));
  const candidate = `${prefix}-${baseSlug}`.slice(0, 32);

  const used = new Set(existingCodes.map((c) => c.toUpperCase()));
  if (!used.has(candidate)) return candidate;

  for (let i = 2; i <= 99; i++) {
    const next = `${candidate}-${i}`.slice(0, 36);
    if (!used.has(next)) return next;
  }
  return `${prefix}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

/**
 * Plays a short crisp POS scanner confirmation beep using Web Audio API.
 */
export function playScanBeep(kind: 'ok' | 'err' = 'ok'): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === 'ok' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'ok' ? 1480 : 320, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (kind === 'ok' ? 0.09 : 0.18));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (kind === 'ok' ? 0.1 : 0.2));
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 260);
  } catch {
    // Ignore audio context restrictions
  }
}

/**
 * Renders a crisp printable PNG sticker with a bold, high-contrast 1D Code-128B Barcode,
 * Item Name, Spec, Price, and Shop Name — ready for both Camera Barcode Scanners & USB Laser Scanners.
 */
export function renderBarcodeStickerPng(
  item: ShopBarcodeItem,
  shopName: string,
  currency: string
): string {
  const width = 640;
  const height = 340;
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(2, 2);

  // Clean crisp white label with subtle cut border
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, width - 20, height - 20);

  const pad = 32;

  // Shop name & Category
  ctx.fillStyle = '#475569';
  ctx.font = '700 13px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    `${shopName.toUpperCase()}  ·  ${BARCODE_CATEGORY_META[item.category].label.toUpperCase()}`,
    pad,
    42
  );

  // Price top-right
  ctx.fillStyle = '#000000';
  ctx.font = '800 26px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(formatCurrency(item.price, currency), width - pad, 82);

  // Item Label left
  ctx.fillStyle = '#000000';
  ctx.font = '800 25px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const titleText = item.label.length > 26 ? `${item.label.slice(0, 25)}…` : item.label;
  ctx.fillText(titleText, pad, 80);

  // Spec / Warranty subtitle
  const subParts: string[] = [];
  if (item.spec) subParts.push(item.spec);
  if (item.category === 'selling' && item.warranty) subParts.push(`Warranty: ${item.warranty}`);
  if (subParts.length > 0) {
    ctx.font = '600 14px "DM Sans", -apple-system, sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(subParts.join('  ·  '), pad, 108);
  }

  // Divider
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, 130);
  ctx.lineTo(width - pad, 130);
  ctx.stroke();

  // Tall, wide, crisp 1D Code-128B Barcode across bottom (ideal for Camera & USB Laser Scanners)
  const encoded = encodeCode128B(item.code);
  const bcAreaX = pad;
  const bcAreaY = 148;
  const bcAreaW = width - pad * 2;
  const bcAreaH = 128;
  const modulePx = Math.min(3.8, bcAreaW / encoded.totalModules);
  const actualW = encoded.totalModules * modulePx;
  const startX = bcAreaX + (bcAreaW - actualW) / 2;

  ctx.fillStyle = '#000000';
  for (const bar of encoded.bars) {
    ctx.fillRect(startX + bar.x * modulePx, bcAreaY, bar.w * modulePx, bcAreaH);
  }

  // Human-readable code text below barcode
  ctx.fillStyle = '#000000';
  ctx.font = '700 20px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(item.code, width / 2, 308);

  return canvas.toDataURL('image/png');
}
