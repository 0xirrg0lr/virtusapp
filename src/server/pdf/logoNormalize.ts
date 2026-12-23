// Server-side PNG logo normalizer: trims outer transparent / near-white whitespace margins
// and centers the artwork proportionally onto a fixed LOGO_WIDTH × LOGO_HEIGHT transparent PNG
// so every logo renders at a consistent visual size in the UI and in generated reports.
import { deflateSync } from "node:zlib";
import { AVATAR_SIZE, LOGO_HEIGHT, LOGO_PADDING, LOGO_WIDTH, MAX_AVATAR_CHARS, MAX_LOGO_CHARS } from "@/shared/constants";
import { decodeImage, parseDataUrl } from "./images";

// Standard IEEE 802.3 CRC-32 table for PNG chunks.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Encode an RGBA pixel buffer (width × height × 4) as a standard 8-bit RGBA PNG. */
export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Use PNG Sub filter (type 1) per scanline for compact output.
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const outRow = y * (stride + 1);
    const inRow = y * stride;
    raw[outRow] = 1;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[inRow + x - 4] : 0;
      raw[outRow + 1 + x] = (rgba[inRow + x] - left) & 0xff;
    }
  }
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

function isBackgroundPixel(r: number, g: number, b: number, a: number, trimWhite: boolean): boolean {
  return a <= 12 || (trimWhite && r >= 245 && g >= 245 && b >= 245);
}

/**
 * Trim empty outer margins from an RGBA image and draw it proportionally centered inside a
 * fixed `targetW × targetH` transparent canvas using premultiplied-alpha bilinear sampling.
 */
export function fitRgbaToFixedCanvas(
  src: Uint8Array,
  sw: number,
  sh: number,
  targetW = LOGO_WIDTH,
  targetH = LOGO_HEIGHT,
  padding = LOGO_PADDING
): Uint8Array {
  const corners = [
    0,
    (sw - 1) * 4,
    (sh - 1) * sw * 4,
    ((sh - 1) * sw + (sw - 1)) * 4,
  ];
  let bgCorners = 0;
  for (const i of corners) {
    if (isBackgroundPixel(src[i], src[i + 1], src[i + 2], src[i + 3], true)) bgCorners += 1;
  }
  const trimWhite = bgCorners >= 3;

  let minX = sw;
  let minY = sh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = (y * sw + x) * 4;
      if (!isBackgroundPixel(src[i], src[i + 1], src[i + 2], src[i + 3], trimWhite)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    minX = 0;
    minY = 0;
    maxX = sw - 1;
    maxY = sh - 1;
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const innerW = Math.max(1, targetW - padding * 2);
  const innerH = Math.max(1, targetH - padding * 2);
  const scale = Math.min(innerW / cropW, innerH / cropH);
  const drawW = Math.max(1, Math.round(cropW * scale));
  const drawH = Math.max(1, Math.round(cropH * scale));
  const offX = Math.floor((targetW - drawW) / 2);
  const offY = Math.floor((targetH - drawH) / 2);

  const dst = new Uint8Array(targetW * targetH * 4);
  for (let dy = 0; dy < drawH; dy++) {
    const sy = minY + ((dy + 0.5) * cropH) / drawH - 0.5;
    const y0 = Math.max(minY, Math.min(maxY, Math.floor(sy)));
    const y1 = Math.max(minY, Math.min(maxY, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let dx = 0; dx < drawW; dx++) {
      const sx = minX + ((dx + 0.5) * cropW) / drawW - 0.5;
      const x0 = Math.max(minX, Math.min(maxX, Math.floor(sx)));
      const x1 = Math.max(minX, Math.min(maxX, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const a00 = src[i00 + 3] * w00;
      const a10 = src[i10 + 3] * w10;
      const a01 = src[i01 + 3] * w01;
      const a11 = src[i11 + 3] * w11;
      const aSum = a00 + a10 + a01 + a11;

      const outIdx = ((offY + dy) * targetW + (offX + dx)) * 4;
      if (aSum <= 0.5) continue;

      dst[outIdx] = Math.min(255, Math.round((src[i00] * a00 + src[i10] * a10 + src[i01] * a01 + src[i11] * a11) / aSum));
      dst[outIdx + 1] = Math.min(255, Math.round((src[i00 + 1] * a00 + src[i10 + 1] * a10 + src[i01 + 1] * a01 + src[i11 + 1] * a11) / aSum));
      dst[outIdx + 2] = Math.min(255, Math.round((src[i00 + 2] * a00 + src[i10 + 2] * a10 + src[i01 + 2] * a01 + src[i11 + 2] * a11) / aSum));
      dst[outIdx + 3] = Math.min(255, Math.round(aSum));
    }
  }
  return dst;
}

/**
 * Validate and normalize a logo data URL. PNG logos are auto-trimmed and centered into a fixed
 * `LOGO_WIDTH × LOGO_HEIGHT` PNG so every logo has consistent proportions everywhere.
 */
export function normalizeLogoDataUrl(dataUrl: string): string {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error("Invalid logo data URL");
  const img = decodeImage(parsed.bytes);
  if (img.kind !== "raw") return dataUrl;

  const rgba = new Uint8Array(img.width * img.height * 4);
  const pixelCount = img.width * img.height;
  for (let p = 0; p < pixelCount; p++) {
    const o = p * 4;
    if (img.gray) {
      const v = img.pixels[p];
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
    } else {
      const s = p * 3;
      rgba[o] = img.pixels[s];
      rgba[o + 1] = img.pixels[s + 1];
      rgba[o + 2] = img.pixels[s + 2];
    }
    rgba[o + 3] = img.alpha ? img.alpha[p] : 255;
  }

  const fixed = fitRgbaToFixedCanvas(rgba, img.width, img.height);
  const encoded = `data:image/png;base64,${encodePngRgba(LOGO_WIDTH, LOGO_HEIGHT, fixed).toString("base64")}`;
  return encoded.length <= MAX_LOGO_CHARS ? encoded : dataUrl;
}

/**
 * Validate a user profile picture data URL (PNG or JPEG). PNG pictures are center-cropped to a
 * square `AVATAR_SIZE × AVATAR_SIZE` PNG if they are larger; JPEGs are verified and kept as-is.
 */
export function normalizeAvatarDataUrl(dataUrl: string): string {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error("Invalid avatar data URL");
  const img = decodeImage(parsed.bytes);
  if (img.kind !== "raw") return dataUrl;
  if (img.width === AVATAR_SIZE && img.height === AVATAR_SIZE && dataUrl.length <= MAX_AVATAR_CHARS) return dataUrl;

  const side = Math.min(img.width, img.height);
  const sx0 = Math.floor((img.width - side) / 2);
  const sy0 = Math.floor((img.height - side) / 2);
  const dst = new Uint8Array(AVATAR_SIZE * AVATAR_SIZE * 4);
  for (let dy = 0; dy < AVATAR_SIZE; dy++) {
    const sy = sy0 + Math.min(side - 1, Math.floor(((dy + 0.5) * side) / AVATAR_SIZE));
    for (let dx = 0; dx < AVATAR_SIZE; dx++) {
      const sx = sx0 + Math.min(side - 1, Math.floor(((dx + 0.5) * side) / AVATAR_SIZE));
      const p = sy * img.width + sx;
      const o = (dy * AVATAR_SIZE + dx) * 4;
      if (img.gray) {
        const v = img.pixels[p];
        dst[o] = v;
        dst[o + 1] = v;
        dst[o + 2] = v;
      } else {
        dst[o] = img.pixels[p * 3];
        dst[o + 1] = img.pixels[p * 3 + 1];
        dst[o + 2] = img.pixels[p * 3 + 2];
      }
      dst[o + 3] = img.alpha ? img.alpha[p] : 255;
    }
  }
  const encoded = `data:image/png;base64,${encodePngRgba(AVATAR_SIZE, AVATAR_SIZE, dst).toString("base64")}`;
  return encoded.length <= MAX_AVATAR_CHARS ? encoded : dataUrl;
}
