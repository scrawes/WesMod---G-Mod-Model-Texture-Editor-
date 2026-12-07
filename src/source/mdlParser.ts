import * as THREE from 'three';
import {
  BodygroupGroup,
  BodygroupOption,
  ParsedSourceMesh,
  ParsedSourceModel,
  SkinFamily,
  SourceBone,
} from '../types/gmod';

const SOURCE_TO_METERS = 0.0254;

function readCString(bytes: Uint8Array, offset: number, maxLen = 128): string {
  if (offset < 0 || offset >= bytes.length) return '';
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) {
    end++;
  }
  let s = '';
  for (let i = offset; i < end; i++) {
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

export function sourceVecToThree(sx: number, sy: number, sz: number): [number, number, number] {
  return [sy * SOURCE_TO_METERS, sz * SOURCE_TO_METERS, sx * SOURCE_TO_METERS];
}

export function threeVecToSource(x: number, y: number, z: number): [number, number, number] {
  return [z / SOURCE_TO_METERS, x / SOURCE_TO_METERS, y / SOURCE_TO_METERS];
}

interface VvdVertex {
  weights: [number, number, number];
  bones: [number, number, number];
  numBones: number;
  pos: [number, number, number];
  normal: [number, number, number];
  uv: [number, number];
}

function parseVVD(buffer: Uint8Array): { checksum: number; vertices: VvdVertex[] } {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const id = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (id !== 'IDSV') {
    throw new Error('Geçersiz .vvd dosya başlığı (IDSV bekleniyordu).');
  }

  const checksum = view.getInt32(8, true);
  const numLODVertexes0 = view.getInt32(16, true);
  const numFixups = view.getInt32(48, true);
  const fixupTableStart = view.getInt32(52, true);
  const vertexDataStart = view.getInt32(56, true);

  const readVert = (idx: number): VvdVertex => {
    const off = vertexDataStart + idx * 48;
    if (off + 48 > buffer.byteLength) {
      return {
        weights: [1, 0, 0],
        bones: [0, 0, 0],
        numBones: 1,
        pos: [0, 0, 0],
        normal: [0, 0, 1],
        uv: [0, 0],
      };
    }
    return {
      weights: [
        view.getFloat32(off, true),
        view.getFloat32(off + 4, true),
        view.getFloat32(off + 8, true),
      ],
      bones: [view.getUint8(off + 12), view.getUint8(off + 13), view.getUint8(off + 14)],
      numBones: Math.max(1, Math.min(3, view.getUint8(off + 15))),
      pos: [
        view.getFloat32(off + 16, true),
        view.getFloat32(off + 20, true),
        view.getFloat32(off + 24, true),
      ],
      normal: [
        view.getFloat32(off + 28, true),
        view.getFloat32(off + 32, true),
        view.getFloat32(off + 36, true),
      ],
      uv: [view.getFloat32(off + 40, true), view.getFloat32(off + 44, true)],
    };
  };

  const vertices: VvdVertex[] = [];
  if (numFixups > 0 && fixupTableStart > 0) {
    for (let f = 0; f < numFixups; f++) {
      const fOff = fixupTableStart + f * 12;
      if (fOff + 12 > buffer.byteLength) break;
      const lod = view.getInt32(fOff, true);
      const sourceVertexID = view.getInt32(fOff + 4, true);
      const numVertexes = view.getInt32(fOff + 8, true);
      if (lod >= 0) {
        for (let i = 0; i < numVertexes; i++) {
          vertices.push(readVert(sourceVertexID + i));
        }
      }
    }
  } else {
    for (let i = 0; i < numLODVertexes0; i++) {
      vertices.push(readVert(i));
    }
  }

  return { checksum, vertices };
}

interface VtxMeshIndices {
  triangles: number[];
}

function parseVTX(buffer: Uint8Array): VtxMeshIndices[][][] {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const version = view.getInt32(0, true);
  if (version !== 7) {
    throw new Error(`Desteklenmeyen VTX sürümü (${version}). VTX v7 bekleniyor.`);
  }

  const numBodyParts = view.getInt32(28, true);
  const bodyPartOffset = view.getInt32(32, true);
  const result: VtxMeshIndices[][][] = [];

  for (let bp = 0; bp < numBodyParts; bp++) {
    const bpOff = bodyPartOffset + bp * 8;
    if (bpOff + 8 > buffer.byteLength) break;
    const numModels = view.getInt32(bpOff, true);
    const modelOffset = bpOff + view.getInt32(bpOff + 4, true);
    const bpModels: VtxMeshIndices[][] = [];

    for (let m = 0; m < numModels; m++) {
      const mOff = modelOffset + m * 8;
      if (mOff + 8 > buffer.byteLength) break;
      const numLODs = view.getInt32(mOff, true);
      const lodOffset = mOff + view.getInt32(mOff + 4, true);
      const meshList: VtxMeshIndices[] = [];

      if (numLODs > 0 && lodOffset + 12 <= buffer.byteLength) {
        const numMeshes = view.getInt32(lodOffset, true);
        const meshOffset = lodOffset + view.getInt32(lodOffset + 4, true);

        for (let me = 0; me < numMeshes; me++) {
          const meOff = meshOffset + me * 9;
          if (meOff + 9 > buffer.byteLength) break;
          const numStripGroups = view.getInt32(meOff, true);
          const stripGroupOffset = meOff + view.getInt32(meOff + 4, true);
          const triangles: number[] = [];

          for (let sg = 0; sg < numStripGroups; sg++) {
            const sgOff = stripGroupOffset + sg * 25;
            if (sgOff + 25 > buffer.byteLength) break;
            const numVerts = view.getInt32(sgOff, true);
            const vertOffset = sgOff + view.getInt32(sgOff + 4, true);
            const numIndices = view.getInt32(sgOff + 8, true);
            const indexOffset = sgOff + view.getInt32(sgOff + 12, true);
            const numStrips = view.getInt32(sgOff + 16, true);
            const stripOffset = sgOff + view.getInt32(sgOff + 20, true);

            const sgOrigVertIDs = new Uint16Array(numVerts);
            for (let v = 0; v < numVerts; v++) {
              const vOff = vertOffset + v * 9;
              if (vOff + 6 > buffer.byteLength) break;
              sgOrigVertIDs[v] = view.getUint16(vOff + 4, true);
            }

            const rawIndices = new Uint16Array(numIndices);
            for (let idx = 0; idx < numIndices; idx++) {
              const iOff = indexOffset + idx * 2;
              if (iOff + 2 > buffer.byteLength) break;
              rawIndices[idx] = view.getUint16(iOff, true);
            }

            for (let st = 0; st < numStrips; st++) {
              const stOff = stripOffset + st * 27;
              if (stOff + 27 > buffer.byteLength) break;
              const stNumIndices = view.getInt32(stOff, true);
              const stIndexOffset = view.getInt32(stOff + 4, true);
              const stFlags = view.getUint8(stOff + 18);
              const isTriStrip = (stFlags & 0x02) !== 0;

              if (isTriStrip) {
                for (let k = 0; k < stNumIndices - 2; k++) {
                  const i0 = rawIndices[stIndexOffset + k];
                  const i1 = rawIndices[stIndexOffset + k + 1];
                  const i2 = rawIndices[stIndexOffset + k + 2];
                  if (i0 === i1 || i1 === i2 || i0 === i2) continue;
                  if (k % 2 === 0) {
                    triangles.push(sgOrigVertIDs[i0], sgOrigVertIDs[i1], sgOrigVertIDs[i2]);
                  } else {
                    triangles.push(sgOrigVertIDs[i0], sgOrigVertIDs[i2], sgOrigVertIDs[i1]);
                  }
                }
              } else {
                for (let k = 0; k + 2 < stNumIndices; k += 3) {
                  const i0 = rawIndices[stIndexOffset + k];
                  const i1 = rawIndices[stIndexOffset + k + 1];
                  const i2 = rawIndices[stIndexOffset + k + 2];
                  triangles.push(sgOrigVertIDs[i0], sgOrigVertIDs[i1], sgOrigVertIDs[i2]);
                }
              }
            }
          }
          meshList.push({ triangles });
        }
      }
      bpModels.push(meshList);
    }
    result.push(bpModels);
  }

  return result;
}

export function parseSourceMDLBundle(files: {
  mdl: Uint8Array;
  mdlFileName: string;
  vvd?: Uint8Array;
  vtx?: Uint8Array;
  phy?: Uint8Array;
}): ParsedSourceModel {
  const { mdl, mdlFileName, vvd, vtx, phy } = files;
  const view = new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength);
  const warnings: string[] = [];

  const sig = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (sig !== 'IDST') {
    throw new Error('Geçersiz .mdl dosyası ("IDST" başlığı bulunamadı).');
  }

  const mdlVersion = view.getInt32(4, true);
  const checksum = view.getInt32(8, true);
  const internalName = readCString(mdl, 12, 64) || mdlFileName;

  const numBones = view.getInt32(156, true);
  const boneIndex = view.getInt32(160, true);
  const numTextures = view.getInt32(204, true);
  const textureIndex = view.getInt32(208, true);
  const numCdTextures = view.getInt32(212, true);
  const cdTextureIndex = view.getInt32(216, true);
  const numSkinRef = view.getInt32(220, true);
  const numSkinFamilies = view.getInt32(224, true);
  const skinIndex = view.getInt32(228, true);
  const numBodyParts = view.getInt32(232, true);
  const bodyPartIndex = view.getInt32(236, true);

  // Parse bones (216 bytes per mstudiobone_t)
  const bones: SourceBone[] = [];
  for (let i = 0; i < numBones; i++) {
    const off = boneIndex + i * 216;
    if (off + 216 > mdl.byteLength) break;
    const sznameindex = view.getInt32(off, true);
    const parentId = view.getInt32(off + 4, true);
    const name = readCString(mdl, off + sznameindex, 64) || `Bone_${i}`;

    const sx = view.getFloat32(off + 32, true);
    const sy = view.getFloat32(off + 36, true);
    const sz = view.getFloat32(off + 40, true);

    const qx = view.getFloat32(off + 44, true);
    const qy = view.getFloat32(off + 48, true);
    const qz = view.getFloat32(off + 52, true);
    const qw = view.getFloat32(off + 56, true);

    const tPos = sourceVecToThree(sx, sy, sz);
    const tQuat = new THREE.Quaternion(qy, qz, qx, qw).normalize();
    const tEuler = new THREE.Euler().setFromQuaternion(tQuat);

    bones.push({
      id: i,
      name,
      parentId,
      position: tPos,
      quaternion: [tQuat.x, tQuat.y, tQuat.z, tQuat.w],
      euler: [tEuler.x, tEuler.y, tEuler.z],
      sourcePos: [sx, sy, sz],
    });
  }

  // Parse cdmaterials
  const cdMaterials: string[] = [];
  for (let i = 0; i < numCdTextures; i++) {
    const ptrOff = cdTextureIndex + i * 4;
    if (ptrOff + 4 > mdl.byteLength) break;
    const strOff = view.getInt32(ptrOff, true);
    const matPath = readCString(mdl, strOff, 128).replace(/\\/g, '/');
    if (matPath) cdMaterials.push(matPath);
  }

  // Parse textures (64 bytes per mstudiotexture_t)
  const textureNames: string[] = [];
  for (let i = 0; i < numTextures; i++) {
    const off = textureIndex + i * 64;
    if (off + 64 > mdl.byteLength) break;
    const sznameindex = view.getInt32(off, true);
    const name = readCString(mdl, off + sznameindex, 64);
    if (name) textureNames.push(name);
  }

  // Parse Skin Families ($texturegroup)
  const skinFamilies: SkinFamily[] = [];
  if (numSkinFamilies > 0 && numSkinRef > 0 && skinIndex > 0) {
    for (let s = 0; s < numSkinFamilies; s++) {
      const textureIndices: number[] = [];
      for (let r = 0; r < numSkinRef; r++) {
        const off = skinIndex + (s * numSkinRef + r) * 2;
        if (off + 2 > mdl.byteLength) break;
        textureIndices.push(view.getInt16(off, true));
      }
      skinFamilies.push({
        index: s,
        name: `Skin ${s}`,
        textureIndices,
      });
    }
  } else {
    skinFamilies.push({
      index: 0,
      name: 'Skin 0 (Varsayılan)',
      textureIndices: textureNames.map((_, idx) => idx),
    });
  }

  // Parse VVD & VTX if provided
  let parsedVvd: ReturnType<typeof parseVVD> | null = null;
  let parsedVtx: VtxMeshIndices[][][] | null = null;

  if (vvd) {
    try {
      parsedVvd = parseVVD(vvd);
      if (parsedVvd.checksum !== checksum) {
        warnings.push('VVD checksum MDL ile birebir eşleşmiyor (geometri yine de çözümlendi).');
      }
    } catch (e) {
      warnings.push(e instanceof Error ? e.message : 'VVD okunamadı.');
    }
  } else {
    warnings.push('Tam 3D mesh için .vvd dosyası eksik — yalnızca iskelet ve materyal yuvaları yüklendi.');
  }

  if (vtx) {
    try {
      parsedVtx = parseVTX(vtx);
    } catch (e) {
      warnings.push(e instanceof Error ? e.message : 'VTX okunamadı.');
    }
  } else if (vvd) {
    warnings.push('Üçgen dizini için .dx90.vtx dosyası eksik.');
  }

  const bodygroups: BodygroupGroup[] = [];
  const meshes: ParsedSourceMesh[] = [];

  for (let bp = 0; bp < numBodyParts; bp++) {
    const bpOff = bodyPartIndex + bp * 16;
    if (bpOff + 16 > mdl.byteLength) break;
    const bpNameIdx = view.getInt32(bpOff, true);
    const numModels = view.getInt32(bpOff + 4, true);
    const modelIdx = view.getInt32(bpOff + 12, true);
    const bodypartName = readCString(mdl, bpOff + bpNameIdx, 64) || `bodypart_${bp}`;
    const modelsStart = bpOff + modelIdx;

    const options: BodygroupOption[] = [];

    for (let m = 0; m < numModels; m++) {
      const mOff = modelsStart + m * 148;
      if (mOff + 148 > mdl.byteLength) break;
      const modelName = readCString(mdl, mOff, 64) || `${bodypartName}_${m}`;
      const numMeshes = view.getInt32(mOff + 72, true);
      const meshIdx = view.getInt32(mOff + 76, true);
      const modelVertexIndexBytes = view.getInt32(mOff + 84, true);
      const modelBaseVert = Math.floor(modelVertexIndexBytes / 48);

      const isBlank = modelName.toLowerCase() === 'blank' || numMeshes === 0;
      const meshKeys: string[] = [];
      let totalModelTris = 0;
      let totalModelVerts = 0;

      if (!isBlank) {
        for (let me = 0; me < numMeshes; me++) {
          const meOff = mOff + meshIdx + me * 116;
          if (meOff + 116 > mdl.byteLength) break;
          const materialIndex = view.getInt32(meOff, true);
          const meshNumVerts = view.getInt32(meOff + 8, true);
          const meshVertexOffset = view.getInt32(meOff + 12, true);

          const vtxTris = parsedVtx?.[bp]?.[m]?.[me]?.triangles ?? [];
          if (parsedVvd && vtxTris.length > 0 && meshNumVerts > 0) {
            const vertCount = meshNumVerts;
            const positions = new Float32Array(vertCount * 3);
            const normals = new Float32Array(vertCount * 3);
            const uvs = new Float32Array(vertCount * 2);
            const skinIndices = new Uint16Array(vertCount * 4);
            const skinWeights = new Float32Array(vertCount * 4);

            for (let v = 0; v < vertCount; v++) {
              const srcVert = parsedVvd.vertices[modelBaseVert + meshVertexOffset + v];
              if (!srcVert) continue;
              const [tx, ty, tz] = sourceVecToThree(srcVert.pos[0], srcVert.pos[1], srcVert.pos[2]);
              const [nx, ny, nz] = [srcVert.normal[1], srcVert.normal[2], srcVert.normal[0]];
              positions[v * 3] = tx;
              positions[v * 3 + 1] = ty;
              positions[v * 3 + 2] = tz;
              normals[v * 3] = nx;
              normals[v * 3 + 1] = ny;
              normals[v * 3 + 2] = nz;
              uvs[v * 2] = srcVert.uv[0];
              uvs[v * 2 + 1] = 1 - srcVert.uv[1];

              skinIndices[v * 4] = srcVert.bones[0] ?? 0;
              skinIndices[v * 4 + 1] = srcVert.bones[1] ?? 0;
              skinIndices[v * 4 + 2] = srcVert.bones[2] ?? 0;
              skinIndices[v * 4 + 3] = 0;

              const w0 = srcVert.weights[0] ?? 1;
              const w1 = srcVert.numBones > 1 ? (srcVert.weights[1] ?? 0) : 0;
              const w2 = srcVert.numBones > 2 ? (srcVert.weights[2] ?? 0) : 0;
              const sum = w0 + w1 + w2 || 1;
              skinWeights[v * 4] = w0 / sum;
              skinWeights[v * 4 + 1] = w1 / sum;
              skinWeights[v * 4 + 2] = w2 / sum;
              skinWeights[v * 4 + 3] = 0;
            }

            const validIndices: number[] = [];
            let maxTriIdx = 0;
            let minTriIdx = Infinity;
            for (let i = 0; i < vtxTris.length; i++) {
              const v = vtxTris[i];
              if (v > maxTriIdx) maxTriIdx = v;
              if (v < minTriIdx) minTriIdx = v;
            }
            const needsMeshOffsetFix =
              maxTriIdx >= vertCount &&
              minTriIdx >= meshVertexOffset &&
              maxTriIdx - meshVertexOffset < vertCount;
            const idxDelta = needsMeshOffsetFix ? meshVertexOffset : 0;

            for (let i = 0; i + 2 < vtxTris.length; i += 3) {
              const a = vtxTris[i] - idxDelta;
              const b = vtxTris[i + 1] - idxDelta;
              const c = vtxTris[i + 2] - idxDelta;
              if (a >= 0 && b >= 0 && c >= 0 && a < vertCount && b < vertCount && c < vertCount) {
                validIndices.push(a, c, b);
              }
            }

            const meshKey = `bp_${bp}_m_${m}_me_${me}`;
            meshKeys.push(meshKey);
            meshes.push({
              id: meshKey,
              name: meshKey,
              bodypartName: `${bodypartName}:${modelName}`,
              materialIndex,
              positions,
              normals,
              uvs,
              indices: new Uint32Array(validIndices),
              skinIndices,
              skinWeights,
              visible: true,
            });
            totalModelVerts += vertCount;
            totalModelTris += Math.floor(validIndices.length / 3);
          }
        }
      }

      options.push({
        index: m,
        name: isBlank ? 'Yok (Blank)' : modelName.replace(/\.smd$/i, ''),
        isBlank,
        meshKeys,
        triangleCount: totalModelTris,
        vertexCount: totalModelVerts,
      });
    }

    if (options.length > 0) {
      bodygroups.push({
        id: `bg_${bp}_${bodypartName}`,
        index: bp,
        name: bodypartName,
        activeIndex: 0,
        options,
      });
    }
  }

  const rawFiles: Record<string, Uint8Array> = {
    [mdlFileName]: mdl,
  };
  if (vvd) rawFiles[mdlFileName.replace(/\.mdl$/i, '.vvd')] = vvd;
  if (vtx) rawFiles[mdlFileName.replace(/\.mdl$/i, '.dx90.vtx')] = vtx;
  if (phy) rawFiles[mdlFileName.replace(/\.mdl$/i, '.phy')] = phy;

  const cleanName = mdlFileName.replace(/\.mdl$/i, '').split(/[\\/]/).pop() || 'custom_model';

  return {
    sourceType: 'source_mdl',
    modelName: cleanName,
    internalPath: internalName.replace(/\\/g, '/'),
    mdlVersion,
    checksum,
    bones,
    cdMaterials: cdMaterials.length > 0 ? cdMaterials : [`models/${cleanName}/`],
    textureNames: textureNames.length > 0 ? textureNames : ['body'],
    bodygroups,
    skinFamilies,
    activeSkinIndex: 0,
    meshes,
    warnings,
    rawFiles,
  };
}

const STANDARD_VALVE_BIPED: { name: string; parent: string | null; pos: [number, number, number] }[] = [
  { name: 'ValveBiped.Bip01_Pelvis', parent: null, pos: [0, 0.96, 0] },
  { name: 'ValveBiped.Bip01_Spine', parent: 'ValveBiped.Bip01_Pelvis', pos: [0, 0.11, 0] },
  { name: 'ValveBiped.Bip01_Spine1', parent: 'ValveBiped.Bip01_Spine', pos: [0, 0.12, 0] },
  { name: 'ValveBiped.Bip01_Spine2', parent: 'ValveBiped.Bip01_Spine1', pos: [0, 0.14, 0] },
  { name: 'ValveBiped.Bip01_Spine4', parent: 'ValveBiped.Bip01_Spine2', pos: [0, 0.13, 0] },
  { name: 'ValveBiped.Bip01_Neck1', parent: 'ValveBiped.Bip01_Spine4', pos: [0, 0.08, 0.01] },
  { name: 'ValveBiped.Bip01_Head1', parent: 'ValveBiped.Bip01_Neck1', pos: [0, 0.11, 0.01] },
  { name: 'ValveBiped.Bip01_L_Clavicle', parent: 'ValveBiped.Bip01_Spine4', pos: [0.06, 0.02, 0] },
  { name: 'ValveBiped.Bip01_L_UpperArm', parent: 'ValveBiped.Bip01_L_Clavicle', pos: [0.13, -0.02, 0] },
  { name: 'ValveBiped.Bip01_L_Forearm', parent: 'ValveBiped.Bip01_L_UpperArm', pos: [0.10, -0.26, 0.01] },
  { name: 'ValveBiped.Bip01_L_Hand', parent: 'ValveBiped.Bip01_L_Forearm', pos: [0.07, -0.24, 0.02] },
  { name: 'ValveBiped.Bip01_R_Clavicle', parent: 'ValveBiped.Bip01_Spine4', pos: [-0.06, 0.02, 0] },
  { name: 'ValveBiped.Bip01_R_UpperArm', parent: 'ValveBiped.Bip01_R_Clavicle', pos: [-0.13, -0.02, 0] },
  { name: 'ValveBiped.Bip01_R_Forearm', parent: 'ValveBiped.Bip01_R_UpperArm', pos: [-0.10, -0.26, 0.01] },
  { name: 'ValveBiped.Bip01_R_Hand', parent: 'ValveBiped.Bip01_R_Forearm', pos: [-0.07, -0.24, 0.02] },
  { name: 'ValveBiped.Bip01_L_Thigh', parent: 'ValveBiped.Bip01_Pelvis', pos: [0.10, -0.05, 0] },
  { name: 'ValveBiped.Bip01_L_Calf', parent: 'ValveBiped.Bip01_L_Thigh', pos: [0.01, -0.42, -0.01] },
  { name: 'ValveBiped.Bip01_L_Foot', parent: 'ValveBiped.Bip01_L_Calf', pos: [0, -0.42, 0.02] },
  { name: 'ValveBiped.Bip01_R_Thigh', parent: 'ValveBiped.Bip01_Pelvis', pos: [-0.10, -0.05, 0] },
  { name: 'ValveBiped.Bip01_R_Calf', parent: 'ValveBiped.Bip01_R_Thigh', pos: [-0.01, -0.42, -0.01] },
  { name: 'ValveBiped.Bip01_R_Foot', parent: 'ValveBiped.Bip01_R_Calf', pos: [0, -0.42, 0.02] },
];

export function createValveBipedSkeletonOnly(): SourceBone[] {
  const idMap = new Map<string, number>();
  STANDARD_VALVE_BIPED.forEach((b, idx) => idMap.set(b.name, idx));
  return STANDARD_VALVE_BIPED.map((b, idx) => ({
    id: idx,
    name: b.name,
    parentId: b.parent ? (idMap.get(b.parent) ?? -1) : -1,
    position: [...b.pos],
    quaternion: [0, 0, 0, 1],
    euler: [0, 0, 0],
    sourcePos: threeVecToSource(b.pos[0], b.pos[1], b.pos[2]),
  }));
}

