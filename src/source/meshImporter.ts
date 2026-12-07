import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CustomMeshPayload,
  MaterialSlot,
  ParsedSourceMesh,
  ParsedSourceModel,
  SourceBone,
} from '../types/gmod';
import { VirtualImportedFile } from './folderDrop';
import { threeVecToSource } from './mdlParser';
import { classifyMaterialCategory, decodeVTF, parseVMT } from './vtfCodec';

export function buildGeometryFromCustomMesh(payload: CustomMeshPayload): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(payload.positions), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(payload.normals), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(payload.uvs), 2));
  if (payload.indices) {
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(payload.indices), 1));
  }
  return geo;
}

export function normalizePayloadPivot(
  positions: Float32Array,
  normals: Float32Array,
  uvs: Float32Array,
  name: string,
  format: CustomMeshPayload['format'],
  indices?: Uint32Array
): CustomMeshPayload {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  if (!Number.isFinite(minX)) {
    return {
      name,
      format,
      positions,
      normals,
      uvs,
      indices,
      triangleCount: 0,
      rawCenter: [0, 0, 0],
      rawSize: [0.1, 0.1, 0.1],
      isWorldPosed: false,
    };
  }

  const rawSx = maxX - minX;
  const rawSy = maxY - minY;
  const rawSz = maxZ - minZ;
  const maxRawDim = Math.max(rawSx, rawSy, rawSz) || 1;

  // Detect cm (6..250) or mm (>250) exports from Blender/Maya/3dsMax
  let unitScale = 1.0;
  if (maxRawDim > 250) {
    unitScale = 0.001;
  } else if (maxRawDim > 6.0) {
    unitScale = 0.01;
  }

  const cx = ((minX + maxX) * 0.5) * unitScale;
  const cy = ((minY + maxY) * 0.5) * unitScale;
  const cz = ((minZ + maxZ) * 0.5) * unitScale;
  const sx = rawSx * unitScale;
  const sy = rawSy * unitScale;
  const sz = rawSz * unitScale;

  // Only Source-rigged exports (.smd / .mdl_part) carry reliable character world coordinates;
  // standalone .glb/.obj/.fbx props are placed anatomically unless the user chooses "Orijinal Konum".
  const isWorldPosed =
    (format === 'smd' || format === 'mdl_part') &&
    minY * unitScale > 0.05 &&
    cy > 0.25 &&
    cy < 2.2;

  const centeredPos = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    centeredPos[i] = positions[i] * unitScale - cx;
    centeredPos[i + 1] = positions[i + 1] * unitScale - cy;
    centeredPos[i + 2] = positions[i + 2] * unitScale - cz;
  }

  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);

  return {
    name,
    format,
    positions: centeredPos,
    normals,
    uvs,
    indices,
    triangleCount: triCount,
    rawCenter: [cx, cy, cz],
    rawSize: [sx, sy, sz],
    isWorldPosed,
  };
}

function getMeshFormatFromName(fileName: string): 'glb' | 'obj' | 'fbx' | 'dae' | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.glb') || lower.endsWith('.gltf')) return 'glb';
  if (lower.endsWith('.obj')) return 'obj';
  if (lower.endsWith('.fbx')) return 'fbx';
  if (lower.endsWith('.dae')) return 'dae';
  return null;
}

function bytesToBlobUrl(bytes: Uint8Array, fileName: string): string {
  const lower = fileName.toLowerCase();
  const mime = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
        ? 'image/jpeg'
        : lower.endsWith('.gltf')
          ? 'model/gltf+json'
          : lower.endsWith('.glb')
            ? 'model/gltf-binary'
            : 'application/octet-stream';
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return URL.createObjectURL(new Blob([copy.buffer], { type: mime }));
}

export async function bytesToImageDataUrl(bytes: Uint8Array, fileName: string): Promise<string | undefined> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.vtf')) {
    try {
      return decodeVTF(bytes).dataUrl;
    } catch {
      return undefined;
    }
  }

  if (lower.endsWith('.tga')) {
    try {
      const tga = new TGALoader();
      const copy = new Uint8Array(bytes.length);
      copy.set(bytes);
      const parsed = tga.parse(copy.buffer) as unknown as {
        width: number;
        height: number;
        data: Uint8Array | Uint8ClampedArray;
      };
      if (parsed && parsed.width > 0 && parsed.height > 0 && parsed.data) {
        const canvas = document.createElement('canvas');
        canvas.width = parsed.width;
        canvas.height = parsed.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const rgba = new Uint8ClampedArray(parsed.width * parsed.height * 4);
          if (parsed.data.length === rgba.length) {
            rgba.set(parsed.data);
          } else {
            for (let i = 0, j = 0; i < parsed.data.length && j < rgba.length; i += 3, j += 4) {
              rgba[j] = parsed.data[i];
              rgba[j + 1] = parsed.data[i + 1];
              rgba[j + 2] = parsed.data[i + 2];
              rgba[j + 3] = 255;
            }
          }
          ctx.putImageData(new ImageData(rgba, parsed.width, parsed.height), 0, 0);
          return canvas.toDataURL('image/png');
        }
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  if (/\.(png|jpg|jpeg|webp)$/i.test(lower)) {
    const mime = lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: mime });
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Görsel okunamadı.'));
      reader.readAsDataURL(blob);
    });
  }

  return undefined;
}

function textureToDataUrl(tex?: THREE.Texture | null): string | undefined {
  if (!tex || !tex.image) return undefined;
  const img = tex.image as {
    width?: number;
    height?: number;
    data?: Uint8Array | Uint8ClampedArray;
  };
  const w = img.width ?? 0;
  const h = img.height ?? 0;
  if (w <= 0 || h <= 0) return undefined;

  const canvas = document.createElement('canvas');
  canvas.width = Math.min(2048, w);
  canvas.height = Math.min(2048, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  try {
    if (img.data) {
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tCtx = tmp.getContext('2d');
      if (!tCtx) return undefined;
      const rgba = new Uint8ClampedArray(w * h * 4);
      if (img.data.length === rgba.length) {
        rgba.set(img.data);
      } else {
        for (let i = 0, j = 0; i < img.data.length && j < rgba.length; i += 3, j += 4) {
          rgba[j] = img.data[i];
          rgba[j + 1] = img.data[i + 1];
          rgba[j + 2] = img.data[i + 2];
          rgba[j + 3] = 255;
        }
      }
      tCtx.putImageData(new ImageData(rgba, w, h), 0, 0);
      ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(img as CanvasImageSource, 0, 0, canvas.width, canvas.height);
    }
    return canvas.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

function createLoadingManagerFromFiles(extraFiles: VirtualImportedFile[]): {
  manager: THREE.LoadingManager;
  cleanup: () => void;
} {
  const manager = new THREE.LoadingManager();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));

  const blobUrls: string[] = [];
  const byFullPath = new Map<string, string>();
  const byBaseName = new Map<string, string>();

  for (const f of extraFiles) {
    const url = bytesToBlobUrl(f.bytes, f.name);
    blobUrls.push(url);
    const normPath = f.virtualPath.toLowerCase().replace(/\\/g, '/');
    byFullPath.set(normPath, url);
    byBaseName.set(f.name.toLowerCase(), url);
  }

  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const clean = decodeURIComponent(url).toLowerCase().replace(/\\/g, '/').split('?')[0];
    if (byFullPath.has(clean)) return byFullPath.get(clean)!;
    for (const [k, v] of byFullPath.entries()) {
      if (k.endsWith(`/${clean}`) || clean.endsWith(`/${k}`)) return v;
    }
    const base = clean.split('/').pop() || clean;
    if (byBaseName.has(base)) return byBaseName.get(base)!;
    return url;
  });

  return {
    manager,
    cleanup: () => {
      blobUrls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}

async function parseThreeObjectFromVirtualFile(
  file: VirtualImportedFile,
  extraFiles: VirtualImportedFile[]
): Promise<{ root: THREE.Object3D; format: 'glb' | 'obj' | 'fbx' | 'dae' }> {
  const format = getMeshFormatFromName(file.name);
  if (!format) {
    throw new Error('Desteklenmeyen 3D format. .mdl, .smd, .glb, .gltf, .fbx, .obj veya .dae yükleyin.');
  }

  const { manager, cleanup } = createLoadingManagerFromFiles(extraFiles);
  try {
    if (format === 'glb') {
      const loader = new GLTFLoader(manager);
      const copy = new Uint8Array(file.bytes.length);
      copy.set(file.bytes);
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(copy.buffer, '', resolve, reject);
      });
      return { root: gltf.scene, format };
    }

    if (format === 'fbx') {
      const loader = new FBXLoader(manager);
      const copy = new Uint8Array(file.bytes.length);
      copy.set(file.bytes);
      const group = loader.parse(copy.buffer, '');
      return { root: group, format };
    }

    if (format === 'dae') {
      const text = new TextDecoder('utf-8').decode(file.bytes);
      const loader = new ColladaLoader(manager);
      const dae = loader.parse(text, '');
      if (!dae || !dae.scene) {
        throw new Error('Collada (.dae) sahnesi çözümlenemedi.');
      }
      return { root: dae.scene, format };
    }

    // OBJ + optional MTL
    const objText = new TextDecoder('utf-8').decode(file.bytes);
    const objLoader = new OBJLoader(manager);

    const mtllibMatch = objText.match(/^\s*mtllib\s+(.+)$/im);
    const mtlTargetName = mtllibMatch?.[1]?.trim().split(/[/\\]/).pop()?.toLowerCase();
    const objStem = file.name.replace(/\.obj$/i, '').toLowerCase();

    const mtlFile =
      (mtlTargetName && extraFiles.find((f) => f.name.toLowerCase() === mtlTargetName)) ||
      extraFiles.find((f) => f.name.toLowerCase() === `${objStem}.mtl`) ||
      extraFiles.find((f) => f.name.toLowerCase().endsWith('.mtl'));

    if (mtlFile) {
      const mtlText = new TextDecoder('utf-8').decode(mtlFile.bytes);
      const mtlLoader = new MTLLoader(manager);
      const materials = mtlLoader.parse(mtlText, '');
      materials.preload();
      objLoader.setMaterials(materials);
    }

    const obj = objLoader.parse(objText);
    return { root: obj, format };
  } finally {
    window.setTimeout(cleanup, 1500);
  }
}

function extractSkeletonFromScene(
  root: THREE.Object3D,
  unitScale: number,
  offsetX: number,
  offsetY: number,
  offsetZ: number
): { bones: SourceBone[]; boneToId: Map<THREE.Bone, number> } {
  const orderedBones: THREE.Bone[] = [];
  const seen = new Set<THREE.Bone>();

  const registerBone = (b: THREE.Bone) => {
    if (!seen.has(b)) {
      seen.add(b);
      orderedBones.push(b);
    }
  };

  root.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const sk = obj as THREE.SkinnedMesh;
      sk.skeleton?.bones.forEach(registerBone);
    } else if ((obj as THREE.Bone).isBone) {
      registerBone(obj as THREE.Bone);
    }
  });

  const boneToId = new Map<THREE.Bone, number>();
  orderedBones.forEach((b, idx) => boneToId.set(b, idx));

  const bones: SourceBone[] = orderedBones.map((b, idx) => {
    const parentIsBone = b.parent && (b.parent as THREE.Bone).isBone && boneToId.has(b.parent as THREE.Bone);
    const parentId = parentIsBone ? boneToId.get(b.parent as THREE.Bone)! : -1;

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();

    if (parentId >= 0) {
      b.matrix.decompose(pos, quat, scl);
      pos.multiplyScalar(unitScale);
    } else {
      b.matrixWorld.decompose(pos, quat, scl);
      pos.set(pos.x * unitScale - offsetX, pos.y * unitScale - offsetY, pos.z * unitScale - offsetZ);
    }

    const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
    return {
      id: idx,
      name: b.name || `bone_${idx}`,
      parentId,
      position: [pos.x, pos.y, pos.z],
      quaternion: [quat.x, quat.y, quat.z, quat.w],
      euler: [euler.x, euler.y, euler.z],
      sourcePos: threeVecToSource(pos.x, pos.y, pos.z),
    };
  });

  return { bones, boneToId };
}

export function normalizeTexLookupKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\.(png|jpg|jpeg|webp|tga|vtf|vmt|bmp|dds)$/i, '')
    .replace(
      /(_diffuse|_diff|_albedo|_basecolor|_base_color|_color|_col|_normal|_nrm|_bump|_phong|_spec|_rough|_metal|_illum|_emissive|_detail|_ao|_mask|_d|_c|_n|_bm)$/i,
      ''
    )
    .replace(/[^a-z0-9]/g, '');
}

export async function autoMatchTexturesToSlots(
  slots: MaterialSlot[],
  files: VirtualImportedFile[]
): Promise<{ updatedCount: number }> {
  const texFiles = files.filter((f) => /\.(png|jpg|jpeg|webp|tga|vtf)$/i.test(f.name));
  if (texFiles.length === 0 || slots.length === 0) return { updatedCount: 0 };

  const isBump = (name: string) => /(_n|_nrm|_normal|_bump)\./i.test(name);
  const isPhong = (name: string) => /(_phong|_spec|_rough|_gloss)\./i.test(name);
  const isIllum = (name: string) => /(_illum|_emissive|_glow)\./i.test(name);
  const isDetail = (name: string) => /(_detail|_micro)\./i.test(name);

  const diffuseCandidates = texFiles.filter(
    (f) => !isBump(f.name) && !isPhong(f.name) && !isIllum(f.name) && !isDetail(f.name) && !/(_ao|_metal|_mask)\./i.test(f.name)
  );

  let updatedCount = 0;

  const findBestMatch = (slot: MaterialSlot, candidates: VirtualImportedFile[]) => {
    if (candidates.length === 0) return undefined;
    const slotKey = normalizeTexLookupKey(slot.name);
    const btBase = normalizeTexLookupKey(slot.basetexture.split('/').pop() || '');
    return (
      candidates.find((f) => {
        const fk = normalizeTexLookupKey(f.name);
        return fk === slotKey || (btBase && fk === btBase);
      }) ||
      candidates.find((f) => {
        const fk = normalizeTexLookupKey(f.name);
        return (
          (slotKey.length >= 3 && (fk.includes(slotKey) || slotKey.includes(fk))) ||
          (btBase.length >= 3 && (fk.includes(btBase) || btBase.includes(fk)))
        );
      }) ||
      (slots.length === 1 && candidates.length === 1 ? candidates[0] : undefined)
    );
  };

  for (const slot of slots) {
    if (!slot.previewDataUrl) {
      const matched = findBestMatch(slot, diffuseCandidates);
      if (matched) {
        const url = await bytesToImageDataUrl(matched.bytes, matched.name);
        if (url) {
          slot.previewDataUrl = url;
          if (matched.name.toLowerCase().endsWith('.vtf')) {
            slot.vtfBuffer = matched.bytes;
          }
          slot.sourceFormat = `${matched.name} -> VTF RGBA8888`;
          updatedCount++;
        }
      }
    }

    if (!slot.bumpmapDataUrl) {
      const bump = findBestMatch(slot, texFiles.filter((f) => isBump(f.name)));
      if (bump) {
        const url = await bytesToImageDataUrl(bump.bytes, bump.name);
        if (url) {
          slot.bumpmapDataUrl = url;
          if (bump.name.toLowerCase().endsWith('.vtf')) slot.bumpmapVtfBuffer = bump.bytes;
          updatedCount++;
        }
      }
    }

    if (!slot.phongMaskDataUrl) {
      const ph = findBestMatch(slot, texFiles.filter((f) => isPhong(f.name)));
      if (ph) {
        const url = await bytesToImageDataUrl(ph.bytes, ph.name);
        if (url) {
          slot.phongMaskDataUrl = url;
          slot.phong = true;
          if (ph.name.toLowerCase().endsWith('.vtf')) slot.phongMaskVtfBuffer = ph.bytes;
          updatedCount++;
        }
      }
    }

    if (!slot.selfIllumDataUrl) {
      const il = findBestMatch(slot, texFiles.filter((f) => isIllum(f.name)));
      if (il) {
        const url = await bytesToImageDataUrl(il.bytes, il.name);
        if (url) {
          slot.selfIllumDataUrl = url;
          slot.selfillum = true;
          if (il.name.toLowerCase().endsWith('.vtf')) slot.selfIllumVtfBuffer = il.bytes;
          updatedCount++;
        }
      }
    }

    if (!slot.detailDataUrl) {
      const dt = findBestMatch(slot, texFiles.filter((f) => isDetail(f.name)));
      if (dt) {
        const url = await bytesToImageDataUrl(dt.bytes, dt.name);
        if (url) {
          slot.detailDataUrl = url;
          slot.detailScale = slot.detailScale ?? 4;
          if (dt.name.toLowerCase().endsWith('.vtf')) slot.detailVtfBuffer = dt.bytes;
          updatedCount++;
        }
      }
    }
  }

  return { updatedCount };
}

export interface ImportedScenePackageResult {
  model: ParsedSourceModel;
  materials: MaterialSlot[];
  singlePayload?: CustomMeshPayload;
}

export async function importScenePackageToModel(
  primaryFile: VirtualImportedFile,
  allFiles: VirtualImportedFile[],
  namespace = 'player/custom_pm'
): Promise<ImportedScenePackageResult> {
  const cleanFileName = primaryFile.name.replace(/\.[^.]+$/, '');
  const { root, format } = await parseThreeObjectFromVirtualFile(primaryFile, allFiles);
  root.updateMatrixWorld(true);

  const overallBox = new THREE.Box3().setFromObject(root);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  overallBox.getSize(rawSize);
  overallBox.getCenter(rawCenter);

  const maxRawDim = Math.max(rawSize.x, rawSize.y, rawSize.z) || 1;
  let unitScale = 1.0;
  if (maxRawDim > 250) unitScale = 0.001;
  else if (maxRawDim > 6.0) unitScale = 0.01;

  const minY = overallBox.min.y * unitScale;
  const offsetX = rawCenter.x * unitScale;
  const offsetZ = rawCenter.z * unitScale;
  const offsetY = Math.abs(minY) > 0.04 ? minY : 0;

  const { bones, boneToId } = extractSkeletonFromScene(root, unitScale, offsetX, offsetY, offsetZ);

  const slots: MaterialSlot[] = [];
  const matKeyToSlotIndex = new Map<string, number>();

  const registerMaterial = (mat: THREE.Material | undefined, fallbackName: string): number => {
    const rawName = (mat?.name || fallbackName || 'material').replace(/\.vmt$/i, '');
    const key = `${rawName}__${mat?.uuid ?? ''}`;
    if (matKeyToSlotIndex.has(key)) return matKeyToSlotIndex.get(key)!;

    const std = mat as THREE.MeshStandardMaterial | THREE.MeshPhongMaterial | THREE.MeshBasicMaterial | undefined;
    const stdPbr = mat as THREE.MeshStandardMaterial | undefined;
    const colorHex = std && 'color' in std && std.color ? `#${std.color.getHexString()}` : '#ffffff';
    const roughness = std && 'roughness' in std && typeof std.roughness === 'number' ? std.roughness : 0.7;
    const metalness = std && 'metalness' in std && typeof std.metalness === 'number' ? std.metalness : 0.08;
    const previewDataUrl = std && 'map' in std ? textureToDataUrl(std.map) : undefined;
    const bumpmapDataUrl = stdPbr && 'normalMap' in stdPbr ? textureToDataUrl(stdPbr.normalMap) : undefined;
    const selfIllumDataUrl = stdPbr && 'emissiveMap' in stdPbr ? textureToDataUrl(stdPbr.emissiveMap) : undefined;
    const phongMaskDataUrl = stdPbr && 'roughnessMap' in stdPbr ? textureToDataUrl(stdPbr.roughnessMap) : undefined;

    const slot: MaterialSlot = {
      id: `imp_mat_${slots.length}_${Date.now().toString(36)}`,
      name: rawName,
      basetexture: `models/${namespace}/${rawName}`,
      color2: colorHex,
      tintIntensity: 0,
      brightness: 0,
      contrast: 1,
      saturation: 1,
      phong: true,
      phongBoost: 0.8,
      phongExponent: 20,
      rimlight: false,
      halflambert: true,
      nocull: std?.side === THREE.DoubleSide,
      translucent: Boolean(std?.transparent),
      alphatest: Boolean(std?.alphaTest && std.alphaTest > 0),
      selfillum: Boolean(selfIllumDataUrl),
      envmap: false,
      roughness,
      metalness,
      categoryTag: classifyMaterialCategory(rawName),
      previewDataUrl,
      bumpmapDataUrl,
      selfIllumDataUrl,
      phongMaskDataUrl,
      sourceFormat: previewDataUrl ? 'Gömülü Doku -> VTF RGBA8888' : undefined,
    };

    const idx = slots.length;
    slots.push(slot);
    matKeyToSlotIndex.set(key, idx);
    return idx;
  };

  const parsedMeshes: ParsedSourceMesh[] = [];
  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();
  let meshSeq = 0;

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const srcGeo = mesh.geometry;
    if (!srcGeo || !srcGeo.getAttribute('position')) return;

    const cloned = srcGeo.clone();
    cloned.applyMatrix4(mesh.matrixWorld);
    if (!cloned.getAttribute('normal')) {
      cloned.computeVertexNormals();
    }
    if (!cloned.getAttribute('uv')) {
      const cnt = cloned.getAttribute('position').count;
      cloned.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
    }

    normalMat.getNormalMatrix(mesh.matrixWorld);
    const isSkinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh;
    const skBones = isSkinned ? (mesh as THREE.SkinnedMesh).skeleton?.bones ?? [] : [];

    const extractSubset = (startIdx: number, countIdx: number, mat: THREE.Material | undefined, label: string) => {
      const idxAttr = cloned.getIndex();
      const posAttr = cloned.getAttribute('position');
      const normAttr = cloned.getAttribute('normal');
      const uvAttr = cloned.getAttribute('uv');
      const skinIdxAttr = cloned.getAttribute('skinIndex');
      const skinWgtAttr = cloned.getAttribute('skinWeight');

      const vertCount = countIdx;
      if (vertCount < 3) return;

      const positions = new Float32Array(vertCount * 3);
      const normals = new Float32Array(vertCount * 3);
      const uvs = new Float32Array(vertCount * 2);
      const indices = new Uint32Array(vertCount);
      const skinIndices = new Uint16Array(vertCount * 4);
      const skinWeights = new Float32Array(vertCount * 4);

      for (let i = 0; i < vertCount; i++) {
        const vi = idxAttr ? idxAttr.getX(startIdx + i) : startIdx + i;
        vPos.fromBufferAttribute(posAttr, vi);
        positions[i * 3] = vPos.x * unitScale - offsetX;
        positions[i * 3 + 1] = vPos.y * unitScale - offsetY;
        positions[i * 3 + 2] = vPos.z * unitScale - offsetZ;

        vNorm.fromBufferAttribute(normAttr, vi).normalize();
        normals[i * 3] = vNorm.x;
        normals[i * 3 + 1] = vNorm.y;
        normals[i * 3 + 2] = vNorm.z;

        uvs[i * 2] = uvAttr.getX(vi);
        uvs[i * 2 + 1] = uvAttr.getY(vi);
        indices[i] = i;

        if (skinIdxAttr && skinWgtAttr && skBones.length > 0) {
          const b0 = boneToId.get(skBones[skinIdxAttr.getX(vi)]) ?? 0;
          const b1 = boneToId.get(skBones[skinIdxAttr.getY(vi)]) ?? 0;
          const b2 = boneToId.get(skBones[skinIdxAttr.getZ(vi)]) ?? 0;
          const b3 = boneToId.get(skBones[skinIdxAttr.getW(vi)]) ?? 0;
          skinIndices[i * 4] = b0;
          skinIndices[i * 4 + 1] = b1;
          skinIndices[i * 4 + 2] = b2;
          skinIndices[i * 4 + 3] = b3;
          skinWeights[i * 4] = skinWgtAttr.getX(vi);
          skinWeights[i * 4 + 1] = skinWgtAttr.getY(vi);
          skinWeights[i * 4 + 2] = skinWgtAttr.getZ(vi);
          skinWeights[i * 4 + 3] = skinWgtAttr.getW(vi);
        } else {
          skinIndices[i * 4] = 0;
          skinWeights[i * 4] = 1;
        }
      }

      const matIdx = registerMaterial(mat, label);
      const id = `imp_mesh_${meshSeq++}`;
      parsedMeshes.push({
        id,
        name: id,
        bodypartName: label,
        materialIndex: matIdx,
        positions,
        normals,
        uvs,
        indices,
        skinIndices,
        skinWeights,
        visible: true,
      });
    };

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = cloned.groups;
    const totalCount = cloned.getIndex() ? cloned.getIndex()!.count : cloned.getAttribute('position').count;
    const baseMeshName = mesh.name || `${cleanFileName}_${meshSeq + 1}`;

    if (mats.length > 1 && groups.length > 0) {
      groups.forEach((g, gIdx) => {
        const mat = mats[g.materialIndex ?? 0] ?? mats[0];
        const partLabel = mat?.name ? `${baseMeshName}:${mat.name}` : `${baseMeshName}_part${gIdx + 1}`;
        extractSubset(g.start, g.count, mat, partLabel);
      });
    } else {
      extractSubset(0, totalCount, mats[0], baseMeshName);
    }

    cloned.dispose();
  });

  if (parsedMeshes.length === 0) {
    throw new Error('Dosyada görüntülenecek geçerli 3D mesh bulunamadı.');
  }

  const decoder = new TextDecoder('utf-8');
  const vmtFiles = allFiles.filter((f) => f.name.toLowerCase().endsWith('.vmt'));
  for (const vmt of vmtFiles) {
    const vmtBase = vmt.name.replace(/\.vmt$/i, '');
    const parsedVmt = parseVMT(decoder.decode(vmt.bytes), vmtBase);
    const target = slots.find((m) => m.name.toLowerCase() === vmtBase.toLowerCase());
    if (target) Object.assign(target, parsedVmt);
  }

  await autoMatchTexturesToSlots(slots, allFiles);

  let singlePayload: CustomMeshPayload | undefined;
  if (parsedMeshes.length === 1) {
    const only = parsedMeshes[0];
    singlePayload = normalizePayloadPivot(only.positions, only.normals, only.uvs, cleanFileName, format, only.indices);
  }

  const model: ParsedSourceModel = {
    sourceType: 'custom_mesh',
    isStandaloneViewer: true,
    modelName: cleanFileName,
    internalPath: `models/${namespace}/${cleanFileName}.mdl`,
    bones,
    cdMaterials: [`models/${namespace}/`],
    textureNames: slots.map((s) => s.name),
    bodygroups: [],
    skinFamilies: [{ index: 0, name: 'Skin 0 (Varsayılan)', textureIndices: slots.map((_, i) => i) }],
    activeSkinIndex: 0,
    meshes: parsedMeshes,
    warnings:
      bones.length === 0
        ? ['Statik 3D model / kıyafet yüklendi (iskeletsiz). İnceleyebilir veya GMod için sol panelden ValveBiped iskeleti ekleyebilirsin.']
        : [],
    rawFiles: {},
  };

  return { model, materials: slots, singlePayload };
}

function extractGeometryPayload(
  root: THREE.Object3D,
  name: string,
  format: 'glb' | 'obj' | 'fbx' | 'dae'
): CustomMeshPayload {
  const geometries: THREE.BufferGeometry[] = [];
  root.updateMatrixWorld(true);

  root.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      const cloned = mesh.geometry.clone();
      cloned.applyMatrix4(mesh.matrixWorld);
      const nonIndexed = cloned.index ? cloned.toNonIndexed() : cloned;
      if (!nonIndexed.getAttribute('normal')) {
        nonIndexed.computeVertexNormals();
      }
      if (!nonIndexed.getAttribute('uv')) {
        const count = nonIndexed.getAttribute('position').count;
        nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      const clean = new THREE.BufferGeometry();
      clean.setAttribute('position', nonIndexed.getAttribute('position'));
      clean.setAttribute('normal', nonIndexed.getAttribute('normal'));
      clean.setAttribute('uv', nonIndexed.getAttribute('uv'));
      geometries.push(clean);
    }
  });

  if (geometries.length === 0) {
    throw new Error('Dosyada geçerli 3D mesh geometrisi bulunamadı.');
  }

  const merged = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
  if (!merged) {
    throw new Error('Alt mesh parçaları birleştirilemedi.');
  }

  const positions = new Float32Array(merged.getAttribute('position').array);
  const normals = new Float32Array(merged.getAttribute('normal').array);
  const uvs = new Float32Array(merged.getAttribute('uv').array);

  geometries.forEach((g) => g.dispose());
  merged.dispose();

  return normalizePayloadPivot(positions, normals, uvs, name, format);
}

export function payloadFromSourceMesh(mesh: ParsedSourceMesh, label?: string): CustomMeshPayload {
  return normalizePayloadPivot(
    mesh.positions,
    mesh.normals,
    mesh.uvs,
    label || mesh.bodypartName || mesh.name,
    'mdl_part',
    mesh.indices
  );
}

export async function importCustomAccessoryMesh(file: File): Promise<CustomMeshPayload> {
  const format = getMeshFormatFromName(file.name);
  if (!format) {
    throw new Error('Desteklenmeyen parça formatı. .glb, .gltf, .fbx, .obj, .dae veya .smd yükleyin.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const cleanName = file.name.replace(/\.[^.]+$/, '');
  const { root } = await parseThreeObjectFromVirtualFile(
    { name: file.name, virtualPath: file.name, bytes },
    []
  );
  return extractGeometryPayload(root, cleanName, format);
}
