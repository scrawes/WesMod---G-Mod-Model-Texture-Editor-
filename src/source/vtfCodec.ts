import { MaterialSlot } from '../types/gmod';

export interface DecodedVTF {
  width: number;
  height: number;
  version: string;
  formatId: number;
  formatName: string;
  mipmapCount: number;
  rgba: Uint8ClampedArray;
  dataUrl: string;
}

const IMAGE_FORMAT_NAMES: Record<number, string> = {
  0: 'RGBA8888',
  1: 'ABGR8888',
  2: 'RGB888',
  3: 'BGR888',
  4: 'RGB565',
  5: 'I8',
  6: 'IA88',
  12: 'BGRA8888',
  13: 'DXT1',
  14: 'DXT3',
  15: 'DXT5',
  16: 'BGRX8888',
  20: 'DXT1_ONEBITALPHA',
};

function getMipByteSize(formatId: number, w: number, h: number): number {
  const bw = Math.max(1, Math.ceil(w / 4));
  const bh = Math.max(1, Math.ceil(h / 4));
  switch (formatId) {
    case 0: // RGBA8888
    case 1: // ABGR8888
    case 12: // BGRA8888
    case 16: // BGRX8888
      return w * h * 4;
    case 2: // RGB888
    case 3: // BGR888
      return w * h * 3;
    case 4: // RGB565
    case 6: // IA88
      return w * h * 2;
    case 5: // I8
      return w * h;
    case 13: // DXT1
    case 20: // DXT1_ONEBITALPHA
      return bw * bh * 8;
    case 14: // DXT3
    case 15: // DXT5
      return bw * bh * 16;
    default:
      return w * h * 4;
  }
}

function rgb565ToRgb888(c: number): [number, number, number] {
  const r = ((c >> 11) & 0x1f) * 255 / 31;
  const g = ((c >> 5) & 0x3f) * 255 / 63;
  const b = (c & 0x1f) * 255 / 31;
  return [Math.round(r), Math.round(g), Math.round(b)];
}

function decodeDXT1(data: Uint8Array, offset: number, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  const view = new DataView(data.buffer, data.byteOffset + offset, data.byteLength - offset);

  let pos = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (pos + 8 > view.byteLength) break;
      const c0 = view.getUint16(pos, true);
      const c1 = view.getUint16(pos + 2, true);
      const codes = view.getUint32(pos + 4, true);
      pos += 8;

      const [r0, g0, b0] = rgb565ToRgb888(c0);
      const [r1, g1, b1] = rgb565ToRgb888(c1);

      const colors: [number, number, number, number][] = [
        [r0, g0, b0, 255],
        [r1, g1, b1, 255],
        c0 > c1
          ? [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3), 255]
          : [Math.round((r0 + r1) / 2), Math.round((g0 + g1) / 2), Math.round((b0 + b1) / 2), 255],
        c0 > c1
          ? [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3), 255]
          : [0, 0, 0, 0],
      ];

      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const idx = (codes >> (2 * (py * 4 + px))) & 0x03;
          const dst = (y * width + x) * 4;
          out[dst] = colors[idx][0];
          out[dst + 1] = colors[idx][1];
          out[dst + 2] = colors[idx][2];
          out[dst + 3] = colors[idx][3];
        }
      }
    }
  }
  return out;
}

function decodeDXT5(data: Uint8Array, offset: number, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  const view = new DataView(data.buffer, data.byteOffset + offset, data.byteLength - offset);

  let pos = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (pos + 16 > view.byteLength) break;
      const a0 = view.getUint8(pos);
      const a1 = view.getUint8(pos + 1);
      // 48-bit alpha lookup (6 bytes, little-endian)
      let alphaBits = 0n;
      for (let i = 0; i < 6; i++) {
        alphaBits |= BigInt(view.getUint8(pos + 2 + i)) << BigInt(8 * i);
      }

      const alphas = new Uint8Array(8);
      alphas[0] = a0;
      alphas[1] = a1;
      if (a0 > a1) {
        for (let i = 1; i <= 6; i++) {
          alphas[i + 1] = Math.round(((7 - i) * a0 + i * a1) / 7);
        }
      } else {
        for (let i = 1; i <= 4; i++) {
          alphas[i + 1] = Math.round(((5 - i) * a0 + i * a1) / 5);
        }
        alphas[6] = 0;
        alphas[7] = 255;
      }

      const c0 = view.getUint16(pos + 8, true);
      const c1 = view.getUint16(pos + 10, true);
      const codes = view.getUint32(pos + 12, true);
      pos += 16;

      const [r0, g0, b0] = rgb565ToRgb888(c0);
      const [r1, g1, b1] = rgb565ToRgb888(c1);
      const colors: [number, number, number][] = [
        [r0, g0, b0],
        [r1, g1, b1],
        [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3)],
        [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3)],
      ];

      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const pixelIndex = py * 4 + px;
          const cIdx = (codes >> (2 * pixelIndex)) & 0x03;
          const aIdx = Number((alphaBits >> BigInt(3 * pixelIndex)) & 0x07n);
          const dst = (y * width + x) * 4;
          out[dst] = colors[cIdx][0];
          out[dst + 1] = colors[cIdx][1];
          out[dst + 2] = colors[cIdx][2];
          out[dst + 3] = alphas[aIdx];
        }
      }
    }
  }
  return out;
}

function decodeDXT3(data: Uint8Array, offset: number, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const bw = Math.max(1, Math.ceil(width / 4));
  const bh = Math.max(1, Math.ceil(height / 4));
  const view = new DataView(data.buffer, data.byteOffset + offset, data.byteLength - offset);

  let pos = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (pos + 16 > view.byteLength) break;
      const c0 = view.getUint16(pos + 8, true);
      const c1 = view.getUint16(pos + 10, true);
      const codes = view.getUint32(pos + 12, true);
      const [r0, g0, b0] = rgb565ToRgb888(c0);
      const [r1, g1, b1] = rgb565ToRgb888(c1);
      const colors: [number, number, number][] = [
        [r0, g0, b0],
        [r1, g1, b1],
        [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3)],
        [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3)],
      ];

      for (let py = 0; py < 4; py++) {
        const rowAlpha = view.getUint16(pos + py * 2, true);
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const pixelIndex = py * 4 + px;
          const cIdx = (codes >> (2 * pixelIndex)) & 0x03;
          const a4 = (rowAlpha >> (px * 4)) & 0x0f;
          const dst = (y * width + x) * 4;
          out[dst] = colors[cIdx][0];
          out[dst + 1] = colors[cIdx][1];
          out[dst + 2] = colors[cIdx][2];
          out[dst + 3] = a4 * 17;
        }
      }
      pos += 16;
    }
  }
  return out;
}

export function rgbaToDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

export function decodeVTF(buffer: Uint8Array): DecodedVTF {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const sig = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (sig !== 'VTF\0') {
    throw new Error('Geçersiz VTF dosya imzası.');
  }

  const verMajor = view.getUint32(4, true);
  const verMinor = view.getUint32(8, true);
  const headerSize = view.getUint32(12, true);
  const width = view.getUint16(16, true);
  const height = view.getUint16(18, true);
  const flags = view.getUint32(20, true);
  const frames = Math.max(1, view.getUint16(24, true));
  const imageFormat = view.getUint32(52, true); // offset 52 in VTF header!
  const mipmapCount = Math.max(1, view.getUint8(56));
  const lowResFormat = view.getUint32(57, true);
  const lowResW = view.getUint8(61);
  const lowResH = view.getUint8(62);

  // VTF 7.3+ may declare resource dictionary at offset 76..80
  let highResOffset = -1;
  if (verMajor === 7 && verMinor >= 3 && headerSize >= 80) {
    const numResources = view.getUint32(76, true);
    for (let i = 0; i < numResources && 80 + i * 8 + 8 <= buffer.byteLength; i++) {
      const rOffset = 80 + i * 8;
      const tag0 = view.getUint8(rOffset);
      const tag1 = view.getUint8(rOffset + 1);
      const tag2 = view.getUint8(rOffset + 2);
      // 0x30 0x00 0x00 = High-res image resource
      if (tag0 === 0x30 && tag1 === 0x00 && tag2 === 0x00) {
        highResOffset = view.getUint32(rOffset + 4, true);
        break;
      }
    }
  }

  if (highResOffset < 0) {
    let offset = headerSize;
    if (lowResFormat !== 0xffffffff && lowResW > 0 && lowResH > 0) {
      offset += getMipByteSize(lowResFormat, lowResW, lowResH);
    }
    highResOffset = offset;
  }

  const isCubemap = (flags & 0x00004000) !== 0;
  const faces = isCubemap ? 6 : 1;

  // Mipmaps are ordered smallest -> largest. Skip smaller mipmaps to reach mip 0 (full resolution).
  let mip0Offset = highResOffset;
  for (let mip = mipmapCount - 1; mip >= 1; mip--) {
    const mw = Math.max(1, width >> mip);
    const mh = Math.max(1, height >> mip);
    mip0Offset += getMipByteSize(imageFormat, mw, mh) * frames * faces;
  }

  // Clamp if file is truncated or offsets differed
  const expectedSize = getMipByteSize(imageFormat, width, height);
  if (mip0Offset + expectedSize > buffer.byteLength) {
    mip0Offset = Math.max(headerSize, buffer.byteLength - expectedSize);
  }

  let rgba: Uint8ClampedArray;
  if (imageFormat === 13 || imageFormat === 20) {
    rgba = decodeDXT1(buffer, mip0Offset, width, height);
  } else if (imageFormat === 14) {
    rgba = decodeDXT3(buffer, mip0Offset, width, height);
  } else if (imageFormat === 15) {
    rgba = decodeDXT5(buffer, mip0Offset, width, height);
  } else if (imageFormat === 0) {
    rgba = new Uint8ClampedArray(width * height * 4);
    rgba.set(buffer.subarray(mip0Offset, mip0Offset + width * height * 4));
  } else if (imageFormat === 1) {
    // ABGR8888
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const s = mip0Offset + i * 4;
      const d = i * 4;
      rgba[d] = buffer[s + 3] ?? 0;
      rgba[d + 1] = buffer[s + 2] ?? 0;
      rgba[d + 2] = buffer[s + 1] ?? 0;
      rgba[d + 3] = buffer[s] ?? 255;
    }
  } else if (imageFormat === 4) {
    // RGB565
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const s = mip0Offset + i * 2;
      if (s + 2 > buffer.byteLength) break;
      const c = view.getUint16(s, true);
      const [r, g, b] = rgb565ToRgb888(c);
      const d = i * 4;
      rgba[d] = r;
      rgba[d + 1] = g;
      rgba[d + 2] = b;
      rgba[d + 3] = 255;
    }
  } else if (imageFormat === 5 || imageFormat === 6) {
    // I8 / IA88
    const step = imageFormat === 6 ? 2 : 1;
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const s = mip0Offset + i * step;
      const lum = buffer[s] ?? 128;
      const d = i * 4;
      rgba[d] = lum;
      rgba[d + 1] = lum;
      rgba[d + 2] = lum;
      rgba[d + 3] = imageFormat === 6 ? (buffer[s + 1] ?? 255) : 255;
    }
  } else if (imageFormat === 12 || imageFormat === 16) {
    // BGRA8888 / BGRX8888
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const s = mip0Offset + i * 4;
      const d = i * 4;
      rgba[d] = buffer[s + 2] ?? 0;
      rgba[d + 1] = buffer[s + 1] ?? 0;
      rgba[d + 2] = buffer[s] ?? 0;
      rgba[d + 3] = imageFormat === 16 ? 255 : (buffer[s + 3] ?? 255);
    }
  } else if (imageFormat === 2 || imageFormat === 3) {
    // RGB888 / BGR888
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const s = mip0Offset + i * 3;
      const d = i * 4;
      if (imageFormat === 2) {
        rgba[d] = buffer[s] ?? 0;
        rgba[d + 1] = buffer[s + 1] ?? 0;
        rgba[d + 2] = buffer[s + 2] ?? 0;
      } else {
        rgba[d] = buffer[s + 2] ?? 0;
        rgba[d + 1] = buffer[s + 1] ?? 0;
        rgba[d + 2] = buffer[s] ?? 0;
      }
      rgba[d + 3] = 255;
    }
  } else {
    // Fallback neutral preview
    rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 128;
      rgba[i + 1] = 136;
      rgba[i + 2] = 150;
      rgba[i + 3] = 255;
    }
  }

  return {
    width,
    height,
    version: `${verMajor}.${verMinor}`,
    formatId: imageFormat,
    formatName: IMAGE_FORMAT_NAMES[imageFormat] ?? `FORMAT_${imageFormat}`,
    mipmapCount,
    rgba,
    dataUrl: rgbaToDataUrl(rgba, width, height),
  };
}

function nearestPow2(n: number): number {
  const valid = [64, 128, 256, 512, 1024];
  let best = 512;
  let bestDiff = Infinity;
  for (const v of valid) {
    const d = Math.abs(v - n);
    if (d < bestDiff) {
      bestDiff = d;
      best = v;
    }
  }
  return best;
}

export function classifyMaterialCategory(name: string): 'face' | 'hair' | 'outfit' | 'general' {
  const lower = name.toLowerCase();
  if (/face|head|skin|eye|eyeball|iris|pupil|mouth|teeth|tongue|brow|lash|lip|ear|facemap/.test(lower)) {
    return 'face';
  }
  if (/hair|beard|mustache|sakal|sac/.test(lower)) {
    return 'hair';
  }
  if (/robe|cape|cloak|coat|shirt|pant|trouser|tie|scarf|hat|shoe|boot|glove|vest|uniform|skirt|suit|jacket|cloth/.test(lower)) {
    return 'outfit';
  }
  return 'general';
}

export interface TextureAdjustOptions {
  tintHex?: string;
  tintStrength?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Görsel yüklenemedi.'));
    el.src = src;
  });
}

export async function compositeMaterialToCanvas(
  mat: MaterialSlot,
  forceSize?: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  let baseImg: HTMLImageElement | null = null;
  if (mat.previewDataUrl) {
    try {
      baseImg = await loadImageElement(mat.previewDataUrl);
    } catch {
      baseImg = null;
    }
  }

  let paintImg: HTMLImageElement | null = null;
  if (mat.paintLayerDataUrl) {
    try {
      paintImg = await loadImageElement(mat.paintLayerDataUrl);
    } catch {
      paintImg = null;
    }
  }

  const width = forceSize ?? nearestPow2(baseImg?.width || paintImg?.width || 512);
  const height = forceSize ?? nearestPow2(baseImg?.height || paintImg?.height || 512);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  if (baseImg) {
    const b = mat.brightness ?? 0;
    const c = mat.contrast ?? 1;
    const s = mat.saturation ?? 1;
    if (b !== 0 || c !== 1 || s !== 1) {
      ctx.filter = `brightness(${(1 + b).toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)})`;
    }
    ctx.drawImage(baseImg, 0, 0, width, height);
    ctx.filter = 'none';
  } else {
    ctx.fillStyle = mat.color2 && mat.color2 !== '#ffffff' ? mat.color2 : '#cfd6e2';
    ctx.fillRect(0, 0, width, height);
  }

  if (mat.color2 && mat.tintIntensity > 0) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.85, Math.max(0, mat.tintIntensity));
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = mat.color2;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (mat.decals && mat.decals.length > 0) {
    for (const decal of mat.decals) {
      if (!decal.visible || !decal.dataUrl) continue;
      try {
        const dImg = await loadImageElement(decal.dataUrl);
        const drawW = Math.max(4, decal.scale * width);
        const aspect = dImg.height > 0 && dImg.width > 0 ? dImg.height / dImg.width : 1;
        const drawH = drawW * aspect;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, decal.opacity));
        ctx.globalCompositeOperation = decal.blendMode || 'multiply';
        ctx.translate(decal.u * width, decal.v * height);
        ctx.rotate((decal.rotationDeg * Math.PI) / 180);
        ctx.drawImage(dImg, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        ctx.restore();
      } catch {
        // skip broken decal
      }
    }
  }

  if (paintImg) {
    ctx.drawImage(paintImg, 0, 0, width, height);
  }

  return { canvas, width, height };
}

export async function compositeMaterialToDataUrl(
  mat: MaterialSlot,
  forceSize?: number
): Promise<string> {
  const { canvas } = await compositeMaterialToCanvas(mat, forceSize);
  return canvas.toDataURL('image/png');
}

export function encodeCanvasToVTF(canvas: HTMLCanvasElement): {
  buffer: Uint8Array;
  width: number;
  height: number;
  previewDataUrl: string;
} {
  const width = nearestPow2(canvas.width);
  const height = nearestPow2(canvas.height);
  let targetCanvas = canvas;
  if (canvas.width !== width || canvas.height !== height) {
    targetCanvas = document.createElement('canvas');
    targetCanvas.width = width;
    targetCanvas.height = height;
    const tctx = targetCanvas.getContext('2d')!;
    tctx.drawImage(canvas, 0, 0, width, height);
  }

  const ctx = targetCanvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, width, height);
  const pixels = imgData.data;

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  const count = width * height;
  for (let i = 0; i < pixels.length; i += 4) {
    rSum += pixels[i] / 255;
    gSum += pixels[i + 1] / 255;
    bSum += pixels[i + 2] / 255;
  }

  const headerSize = 80;
  const out = new Uint8Array(headerSize + pixels.length);
  const view = new DataView(out.buffer);

  out[0] = 0x56;
  out[1] = 0x54;
  out[2] = 0x46;
  out[3] = 0x00;

  view.setUint32(4, 7, true);
  view.setUint32(8, 2, true);
  view.setUint32(12, headerSize, true);
  view.setUint16(16, width, true);
  view.setUint16(18, height, true);
  view.setUint32(20, 0x00000000, true);
  view.setUint16(24, 1, true);
  view.setUint16(26, 0, true);
  view.setFloat32(32, rSum / count, true);
  view.setFloat32(36, gSum / count, true);
  view.setFloat32(40, bSum / count, true);
  view.setFloat32(48, 1.0, true);
  view.setUint32(52, 0, true); // IMAGE_FORMAT_RGBA8888
  view.setUint8(56, 1);
  view.setUint32(57, 0xffffffff, true);
  view.setUint8(61, 0);
  view.setUint8(62, 0);
  view.setUint16(63, 1, true);

  out.set(pixels, headerSize);

  return {
    buffer: out,
    width,
    height,
    previewDataUrl: targetCanvas.toDataURL('image/png'),
  };
}

/**
 * Encodes an HTMLImageElement or data URL into a valid Source Engine VTF v7.2 RGBA8888 binary file.
 */
export async function encodeImageToVTF(
  imageSource: string,
  tintHex?: string,
  tintStrength = 0,
  adjust?: TextureAdjustOptions
): Promise<{ buffer: Uint8Array; width: number; height: number; previewDataUrl: string }> {
  const img = await loadImageElement(imageSource);

  const width = nearestPow2(img.width);
  const height = nearestPow2(img.height);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const b = adjust?.brightness ?? 0;
  const c = adjust?.contrast ?? 1;
  const s = adjust?.saturation ?? 1;
  if (b !== 0 || c !== 1 || s !== 1) {
    ctx.filter = `brightness(${(1 + b).toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)})`;
  }
  ctx.drawImage(img, 0, 0, width, height);
  ctx.filter = 'none';

  const tStrength = adjust?.tintStrength ?? tintStrength;
  const tHex = adjust?.tintHex ?? tintHex;
  if (tHex && tStrength > 0) {
    ctx.save();
    ctx.globalAlpha = Math.min(0.85, Math.max(0, tStrength));
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = tHex;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  return encodeCanvasToVTF(canvas);
}

export async function encodeMaterialToVTF(
  mat: MaterialSlot
): Promise<{ buffer: Uint8Array; width: number; height: number; previewDataUrl: string }> {
  const { canvas } = await compositeMaterialToCanvas(mat);
  return encodeCanvasToVTF(canvas);
}

export function generateVMT(mat: MaterialSlot, namespace: string): string {
  const ns = namespace.replace(/^models\//, '').replace(/\/+$/, '');
  const cleanName = mat.name.replace(/\.vmt$/i, '');
  const base = mat.basetexture.startsWith('models/')
    ? mat.basetexture
    : `models/${ns}/${cleanName}`;

  const hex = mat.color2.replace('#', '');
  const r = parseInt(hex.slice(0, 2) || 'ff', 16);
  const g = parseInt(hex.slice(2, 4) || 'ff', 16);
  const b = parseInt(hex.slice(4, 6) || 'ff', 16);

  const lines = [
    `"VertexLitGeneric"`,
    `{`,
    `    "$basetexture" "${base}"`,
  ];

  const bumpPath = mat.bumpmap || (mat.bumpmapDataUrl ? `models/${ns}/${cleanName}_n` : '');
  if (bumpPath) {
    lines.push(`    "$bumpmap" "${bumpPath}"`);
  }

  if (mat.color2.toLowerCase() !== '#ffffff') {
    lines.push(`    "$color2" "{${r} ${g} ${b}}"`);
  }

  if (mat.blendTintByBaseAlpha) {
    lines.push(`    "$blendtintbybasealpha" "1"`);
  }

  if (mat.halflambert) {
    lines.push(`    "$halflambert" "1"`);
  }

  if (mat.phong) {
    lines.push(`    "$phong" "1"`);
    lines.push(`    "$phongexponent" "${Math.round(mat.phongExponent)}"`);
    lines.push(`    "$phongboost" "${mat.phongBoost.toFixed(2)}"`);
    lines.push(`    "$phongfresnelranges" "[0.15 0.5 1]"`);
    if (mat.phongMaskDataUrl) {
      lines.push(`    "$phongexponenttexture" "models/${ns}/${cleanName}_phong"`);
    }
    if (mat.basemapAlphaPhongMask) {
      lines.push(`    "$basemapalphaphongmask" "1"`);
    }
    if (mat.phongAlbedoTint) {
      lines.push(`    "$phongalbedotint" "1"`);
    }
  }

  if (mat.rimlight) {
    lines.push(`    "$rimlight" "1"`);
    lines.push(`    "$rimlightexponent" "12"`);
    lines.push(`    "$rimlightboost" "1.2"`);
  }

  if (mat.envmap) {
    lines.push(`    "$envmap" "env_cubemap"`);
    lines.push(`    "$envmaptint" "[0.15 0.15 0.15]"`);
  }

  if (mat.selfillum) {
    lines.push(`    "$selfillum" "1"`);
    const illumPath =
      mat.selfillummask || (mat.selfIllumDataUrl ? `models/${ns}/${cleanName}_illum` : '');
    if (illumPath) {
      lines.push(`    "$selfillummask" "${illumPath}"`);
    }
  }

  const detailPath =
    mat.detailTexture || (mat.detailDataUrl ? `models/${ns}/${cleanName}_detail` : '');
  if (detailPath) {
    lines.push(`    "$detail" "${detailPath}"`);
    lines.push(`    "$detailscale" "${(mat.detailScale ?? 4).toFixed(2)}"`);
    lines.push(`    "$detailblendfactor" "0.6"`);
    lines.push(`    "$detailblendmode" "0"`);
  }

  if (mat.nocull) {
    lines.push(`    "$nocull" "1"`);
  }

  if (mat.alphatest) {
    lines.push(`    "$alphatest" "1"`);
  }

  if (mat.translucent) {
    lines.push(`    "$translucent" "1"`);
  }

  if (mat.additive) {
    lines.push(`    "$additive" "1"`);
  }

  lines.push(`}`);
  return lines.join('\n');
}

export function parseVMT(text: string, fallbackName: string): Partial<MaterialSlot> {
  const getVal = (key: string): string | undefined => {
    const regex = new RegExp(`["']?\\$${key}["']?\\s+["']?([^"'\\r\\n]+)["']?`, 'i');
    const match = text.match(regex);
    return match?.[1]?.trim();
  };

  const basetexture = (getVal('basetexture') ?? getVal('iris') ?? fallbackName).replace(/\\/g, '/');
  const bumpmap = getVal('bumpmap')?.replace(/\\/g, '/');
  const selfillummask = getVal('selfillummask')?.replace(/\\/g, '/');
  const detailTexture = getVal('detail')?.replace(/\\/g, '/');
  const detailScale = parseFloat(getVal('detailscale') ?? '4') || 4;
  const phong = getVal('phong') === '1';
  const phongBoost = parseFloat(getVal('phongboost') ?? '1.0') || 1.0;
  const phongExponent = parseFloat(getVal('phongexponent') ?? '24') || 24;
  const basemapAlphaPhongMask = getVal('basemapalphaphongmask') === '1';
  const blendTintByBaseAlpha = getVal('blendtintbybasealpha') === '1';
  const phongAlbedoTint = getVal('phongalbedotint') === '1';
  const rimlight = getVal('rimlight') === '1';
  const halflambert = getVal('halflambert') === '1';
  const nocull = getVal('nocull') === '1';
  const translucent = getVal('translucent') === '1';
  const alphatest = getVal('alphatest') === '1';
  const additive = getVal('additive') === '1';
  const selfillum = getVal('selfillum') === '1';
  const envmap = Boolean(getVal('envmap'));

  let color2 = '#ffffff';
  const colorRaw = getVal('color2');
  if (colorRaw) {
    const nums = colorRaw.replace(/[{}[\]]/g, '').trim().split(/\s+/).map(Number);
    if (nums.length >= 3 && nums.every((n) => !Number.isNaN(n))) {
      const scale = nums.some((n) => n > 1) ? 1 : 255;
      const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v * scale))).toString(16).padStart(2, '0');
      color2 = `#${toHex(nums[0])}${toHex(nums[1])}${toHex(nums[2])}`;
    }
  }

  return {
    basetexture,
    bumpmap,
    selfillummask,
    detailTexture,
    detailScale,
    color2,
    phong,
    phongBoost,
    phongExponent,
    basemapAlphaPhongMask,
    blendTintByBaseAlpha,
    phongAlbedoTint,
    rimlight,
    halflambert,
    nocull,
    translucent,
    alphatest,
    additive,
    selfillum,
    envmap,
    categoryTag: classifyMaterialCategory(`${fallbackName} ${basetexture}`),
    originalVmt: text,
  };
}
