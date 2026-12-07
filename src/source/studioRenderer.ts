import * as THREE from 'three';
import {
  GpuDeviceInfo,
  MaterialSlot,
  ModelOptimizationReport,
  ParsedSourceModel,
  StudioLightRig,
  StudioRenderSettings,
  StudioResolutionPreset,
} from '../types/gmod';
import { encodeCanvasToVTF } from './vtfCodec';

export const DEFAULT_STUDIO_RENDER_SETTINGS: StudioRenderSettings = {
  lightRig: 'three_point',
  backdrop: 'obsidian',
  resolution: '1080p',
  fovDeg: 38,
  exposure: 1.12,
  toneMapping: 'aces',
  showFloorShadow: true,
  syncViewportLights: true,
  turntableSpin: false,
};

export const RESOLUTION_MAP: Record<
  StudioResolutionPreset,
  { width: number; height: number; label: string; hint: string }
> = {
  '1080p': { width: 1920, height: 1080, label: 'Full HD 1920×1080', hint: '16:9 Sunum' },
  '2k': { width: 2560, height: 1440, label: '2K QHD 2560×1440', hint: '16:9 Yüksek' },
  '4k': { width: 3840, height: 2160, label: '4K UHD 3840×2160', hint: 'GPU Ultra' },
  square: { width: 1440, height: 1440, label: 'Kare 1440×1440', hint: '1:1 Vitrin' },
  spawnicon: { width: 512, height: 512, label: 'GMod Spawnicon 512×512', hint: 'PNG + VTF' },
};

export function queryWebGLGpuInfo(renderer?: THREE.WebGLRenderer): GpuDeviceInfo {
  try {
    const gl = renderer
      ? (renderer.getContext() as WebGL2RenderingContext | WebGLRenderingContext)
      : (document.createElement('canvas').getContext('webgl2') as WebGL2RenderingContext | null);

    if (!gl) {
      return {
        rendererName: 'WebGL Kullanılamıyor',
        vendorName: 'Bilinmiyor',
        isHardwareGpu: false,
        maxTextureSize: 2048,
        maxAnisotropy: 1,
        webglVersion: 'WebGL1',
      };
    }

    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || 'WebGL GPU'
    );
    const vendorStr = String(
      gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR) || 'GPU Vendor'
    );
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
    const isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
    const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

    if (!renderer && gl.getExtension) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    return {
      rendererName: rendererStr.replace(/^ANGLE\s*\(([^,]+),\s*/i, '').replace(/\)$/, ''),
      vendorName: vendorStr,
      isHardwareGpu: !isSoftware,
      maxTextureSize: maxTex,
      maxAnisotropy: maxAniso,
      webglVersion: isWebGL2 ? 'WebGL2' : 'WebGL1',
    };
  } catch {
    return {
      rendererName: 'Standart WebGL Sürücüsü',
      vendorName: 'GPU',
      isHardwareGpu: true,
      maxTextureSize: 4096,
      maxAnisotropy: 4,
      webglVersion: 'WebGL2',
    };
  }
}

export function buildStudioLightRigGroup(
  rig: StudioLightRig,
  isSoftwareGl: boolean
): THREE.Group {
  const group = new THREE.Group();
  group.name = '__studio_light_rig__';

  if (rig === 'three_point') {
    const hemi = new THREE.HemisphereLight(0xf3efe6, 0x16161a, 0.72);
    const key = new THREE.DirectionalLight(0xfff4e4, 2.35);
    key.position.set(2.6, 4.0, 2.9);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -2.0;
    key.shadow.camera.right = 2.0;
    key.shadow.camera.top = 2.4;
    key.shadow.camera.bottom = -0.4;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;

    const fill = new THREE.DirectionalLight(0xdbeafe, 0.85);
    fill.position.set(-2.8, 2.2, 1.8);

    const rim = new THREE.DirectionalLight(0xf3efe6, 1.45);
    rim.position.set(-2.0, 2.8, -2.8);

    group.add(hemi, key, fill, rim);
  } else if (rig === 'dramatic_rim') {
    const hemi = new THREE.HemisphereLight(0xe7e2d8, 0x08080a, 0.38);
    const key = new THREE.SpotLight(0xfff0db, 18, 12, Math.PI / 5, 0.55, 1.6);
    key.position.set(2.2, 3.6, 2.2);
    key.target.position.set(0, 1.0, 0);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0003;

    const rimBack = new THREE.DirectionalLight(0xf3efe6, 2.4);
    rimBack.position.set(-1.6, 2.9, -2.9);

    const sideAccent = new THREE.DirectionalLight(0x94a3b8, 0.65);
    sideAccent.position.set(2.8, 1.2, -1.6);

    group.add(hemi, key, key.target, rimBack, sideAccent);
  } else if (rig === 'softbox') {
    const hemi = new THREE.HemisphereLight(0xf7f4ed, 0x1e1e24, 0.95);
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(1.8, 3.8, 3.2);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;

    if (!isSoftwareGl) {
      const boxLeft = new THREE.RectAreaLight(0xf3efe6, 4.2, 2.4, 3.2);
      boxLeft.position.set(-2.4, 1.8, 1.8);
      boxLeft.lookAt(0, 1.0, 0);

      const boxRight = new THREE.RectAreaLight(0xffffff, 3.4, 2.2, 3.0);
      boxRight.position.set(2.5, 1.9, 1.6);
      boxRight.lookAt(0, 1.0, 0);

      const boxTop = new THREE.RectAreaLight(0xf3efe6, 2.6, 3.0, 2.0);
      boxTop.position.set(0, 3.4, 0.4);
      boxTop.lookAt(0, 1.0, 0);
      group.add(boxLeft, boxRight, boxTop);
    }

    group.add(hemi, key);
  } else {
    // clay_check: crisp neutral geometry check rig
    const hemi = new THREE.HemisphereLight(0xffffff, 0x2a2a30, 1.05);
    const key = new THREE.DirectionalLight(0xffffff, 1.85);
    key.position.set(2.0, 4.2, 2.5);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(1024, 1024);

    const counter = new THREE.DirectionalLight(0xe2e8f0, 0.75);
    counter.position.set(-2.2, 1.0, -2.0);
    group.add(hemi, key, counter);
  }

  return group;
}

export function analyzeModelOptimization(
  model: ParsedSourceModel | null,
  materials: MaterialSlot[]
): ModelOptimizationReport {
  if (!model) {
    return {
      totalTriangles: 0,
      hiddenMeshCount: 0,
      oversizedTextureCount: 0,
      nonPow2TextureCount: 0,
      missingTextureCount: 0,
      estimatedVramMb: 0,
      studiomdlLimitPct: 0,
    };
  }

  let totalTriangles = 0;
  let hiddenMeshCount = 0;
  for (const m of model.meshes) {
    if (m.visible === false) {
      hiddenMeshCount++;
    } else {
      totalTriangles += Math.floor(m.indices.length / 3) - (m.hiddenTriangles?.length ?? 0);
    }
  }

  let oversizedTextureCount = 0;
  let nonPow2TextureCount = 0;
  let missingTextureCount = 0;
  let vramBytes = 0;

  const isPow2 = (v: number) => v > 0 && (v & (v - 1)) === 0;

  for (const slot of materials) {
    if (!slot.previewDataUrl && !slot.paintLayerDataUrl) {
      missingTextureCount++;
      continue;
    }
    const w = slot.sourceWidth ?? 512;
    const h = slot.sourceHeight ?? 512;
    if (w > 1024 || h > 1024) oversizedTextureCount++;
    if (!isPow2(w) || !isPow2(h)) nonPow2TextureCount++;
    vramBytes += w * h * 4 * 1.33;
  }

  return {
    totalTriangles,
    hiddenMeshCount,
    oversizedTextureCount,
    nonPow2TextureCount,
    missingTextureCount,
    estimatedVramMb: Number((vramBytes / (1024 * 1024)).toFixed(1)),
    studiomdlLimitPct: Math.round((totalTriangles / 65535) * 100),
  };
}

function nearestPowerOfTwo(v: number, maxDim = 1024): number {
  const clamped = Math.max(64, Math.min(maxDim, v));
  const pows = [64, 128, 256, 512, 1024, 2048];
  let best = 512;
  let bestDiff = Infinity;
  for (const p of pows) {
    if (p > maxDim) continue;
    const diff = Math.abs(p - clamped);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = p;
    }
  }
  return best;
}

export async function optimizeMaterialSlotsForSource(
  materials: MaterialSlot[],
  maxDim = 1024
): Promise<{ optimized: MaterialSlot[]; changedCount: number }> {
  let changedCount = 0;
  const next: MaterialSlot[] = [];

  for (const slot of materials) {
    if (!slot.previewDataUrl) {
      next.push(slot);
      continue;
    }
    const w = slot.sourceWidth ?? 0;
    const h = slot.sourceHeight ?? 0;
    const isPow2 = w > 0 && h > 0 && (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
    const needsResize = !isPow2 || w > maxDim || h > maxDim;

    if (!needsResize && w > 0 && h > 0) {
      next.push(slot);
      continue;
    }

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = slot.previewDataUrl!;
      });
      const tw = nearestPowerOfTwo(img.naturalWidth || 512, maxDim);
      const th = nearestPowerOfTwo(img.naturalHeight || 512, maxDim);

      if (tw === img.naturalWidth && th === img.naturalHeight && w === tw && h === th) {
        next.push(slot);
        continue;
      }

      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, tw, th);

      const url = canvas.toDataURL('image/png');
      const vtfRes = encodeCanvasToVTF(canvas);
      changedCount++;

      next.push({
        ...slot,
        previewDataUrl: url,
        vtfBuffer: vtfRes.buffer,
        sourceWidth: tw,
        sourceHeight: th,
        sourceFormat: `Optimize ${tw}×${th} (VTF Güç-2)`,
      });
    } catch {
      next.push(slot);
    }
  }

  return { optimized: next, changedCount };
}

export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('GPU görseli dışa aktarılamadı.'));
    }, 'image/png');
  });
}

export async function renderSpawniconVtfFromDataUrl(
  pngDataUrl: string
): Promise<{ pngDataUrl: string; vtfBuffer: Uint8Array }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = pngDataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);
  ctx.drawImage(img, 0, 0, 512, 512);

  const encoded = encodeCanvasToVTF(canvas);
  return {
    pngDataUrl: canvas.toDataURL('image/png'),
    vtfBuffer: encoded.buffer,
  };
}
