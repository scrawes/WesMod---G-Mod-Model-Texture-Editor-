import * as THREE from 'three';
import { ParsedSourceMesh, ParsedSourceModel, SourceBone } from '../types/gmod';
import { computeCharacterBasis, computeMeshBounds } from './autoAlign';
import { createValveBipedSkeletonOnly, threeVecToSource } from './mdlParser';
import { computeBoneWorldMatrices } from './smdCodec';

export const VALVE_BIPED_STANDARD_NAMES = [
  'ValveBiped.Bip01_Pelvis',
  'ValveBiped.Bip01_Spine',
  'ValveBiped.Bip01_Spine1',
  'ValveBiped.Bip01_Spine2',
  'ValveBiped.Bip01_Spine4',
  'ValveBiped.Bip01_Neck1',
  'ValveBiped.Bip01_Head1',
  'ValveBiped.Bip01_L_Clavicle',
  'ValveBiped.Bip01_L_UpperArm',
  'ValveBiped.Bip01_L_Forearm',
  'ValveBiped.Bip01_L_Hand',
  'ValveBiped.Bip01_R_Clavicle',
  'ValveBiped.Bip01_R_UpperArm',
  'ValveBiped.Bip01_R_Forearm',
  'ValveBiped.Bip01_R_Hand',
  'ValveBiped.Bip01_L_Thigh',
  'ValveBiped.Bip01_L_Calf',
  'ValveBiped.Bip01_L_Foot',
  'ValveBiped.Bip01_R_Thigh',
  'ValveBiped.Bip01_R_Calf',
  'ValveBiped.Bip01_R_Foot',
];

const BONE_ALIASES: { target: string; patterns: RegExp[] }[] = [
  { target: 'ValveBiped.Bip01_Pelvis', patterns: [/pelvis/i, /hips?\b/i, /bip_hip\b/i, /root_?hips/i] },
  { target: 'ValveBiped.Bip01_Spine', patterns: [/spine0?$/i, /spine_?01/i, /bip_spine_?0\b/i, /waist/i, /lower.*torso/i] },
  { target: 'ValveBiped.Bip01_Spine1', patterns: [/spine1\b/i, /spine_?02/i, /bip_spine_?1\b/i, /spine\.001/i] },
  { target: 'ValveBiped.Bip01_Spine2', patterns: [/spine2\b/i, /spine_?03/i, /bip_spine_?2\b/i, /spine\.002/i, /chest/i, /upper_?torso/i] },
  { target: 'ValveBiped.Bip01_Spine4', patterns: [/spine4\b/i, /spine3\b/i, /bip_spine_?3\b/i, /upper_?chest/i] },
  { target: 'ValveBiped.Bip01_Neck1', patterns: [/neck/i] },
  { target: 'ValveBiped.Bip01_Head1', patterns: [/head(?!.*end|.*top)/i] },

  { target: 'ValveBiped.Bip01_L_Clavicle', patterns: [/l_?clavicle/i, /clavicle_?l\b/i, /left.*shoulder/i, /shoulder[._\s]?l\b/i, /collar[._\s]?l/i, /left.*collar/i] },
  { target: 'ValveBiped.Bip01_L_UpperArm', patterns: [/l_?upperarm/i, /upper_?arm[._\s]?l\b/i, /left.*arm\b/i, /left.*upper.*arm/i, /bip_upperarm_l/i, /arm_left_shoulder_2/i] },
  { target: 'ValveBiped.Bip01_L_Forearm', patterns: [/l_?forearm/i, /forearm[._\s]?l\b/i, /lower_?arm[._\s]?l\b/i, /left.*forearm/i, /bip_lowerarm_l/i, /left.*elbow/i] },
  { target: 'ValveBiped.Bip01_L_Hand', patterns: [/l_?hand\b/i, /hand[._\s]?l\b/i, /left.*hand\b/i, /bip_hand_l/i, /wrist[._\s]?l/i] },

  { target: 'ValveBiped.Bip01_R_Clavicle', patterns: [/r_?clavicle/i, /clavicle_?r\b/i, /right.*shoulder/i, /shoulder[._\s]?r\b/i, /collar[._\s]?r/i, /right.*collar/i] },
  { target: 'ValveBiped.Bip01_R_UpperArm', patterns: [/r_?upperarm/i, /upper_?arm[._\s]?r\b/i, /right.*arm\b/i, /right.*upper.*arm/i, /bip_upperarm_r/i, /arm_right_shoulder_2/i] },
  { target: 'ValveBiped.Bip01_R_Forearm', patterns: [/r_?forearm/i, /forearm[._\s]?r\b/i, /lower_?arm[._\s]?r\b/i, /right.*forearm/i, /bip_lowerarm_r/i, /right.*elbow/i] },
  { target: 'ValveBiped.Bip01_R_Hand', patterns: [/r_?hand\b/i, /hand[._\s]?r\b/i, /right.*hand\b/i, /bip_hand_r/i, /wrist[._\s]?r/i] },

  { target: 'ValveBiped.Bip01_L_Thigh', patterns: [/l_?thigh/i, /thigh[._\s]?l\b/i, /leg_upper[._\s]?l/i, /left.*upleg/i, /left.*thigh/i, /bip_hip_l/i, /upleg[._\s]?l/i] },
  { target: 'ValveBiped.Bip01_L_Calf', patterns: [/l_?calf/i, /calf[._\s]?l\b/i, /shin[._\s]?l\b/i, /leg_lower[._\s]?l/i, /left.*leg\b/i, /left.*knee/i, /bip_knee_l/i] },
  { target: 'ValveBiped.Bip01_L_Foot', patterns: [/l_?foot\b/i, /foot[._\s]?l\b/i, /ankle[._\s]?l\b/i, /left.*foot\b/i, /bip_foot_l/i] },

  { target: 'ValveBiped.Bip01_R_Thigh', patterns: [/r_?thigh/i, /thigh[._\s]?r\b/i, /leg_upper[._\s]?r/i, /right.*upleg/i, /right.*thigh/i, /bip_hip_r/i, /upleg[._\s]?r/i] },
  { target: 'ValveBiped.Bip01_R_Calf', patterns: [/r_?calf/i, /calf[._\s]?r\b/i, /shin[._\s]?r\b/i, /leg_lower[._\s]?r/i, /right.*leg\b/i, /right.*knee/i, /bip_knee_r/i] },
  { target: 'ValveBiped.Bip01_R_Foot', patterns: [/r_?foot\b/i, /foot[._\s]?r\b/i, /ankle[._\s]?r\b/i, /right.*foot\b/i, /bip_foot_r/i] },
];

export function suggestValveBipedTarget(sourceBoneName: string, targetBoneNames: string[]): string | null {
  const clean = sourceBoneName.replace(/^mixamorig[:_]?/i, '').trim();
  const exact = targetBoneNames.find((t) => t.toLowerCase() === sourceBoneName.toLowerCase());
  if (exact) return exact;

  for (const rule of BONE_ALIASES) {
    if (rule.patterns.some((re) => re.test(clean) || re.test(sourceBoneName))) {
      const candidate =
        targetBoneNames.find((t) => t.toLowerCase() === rule.target.toLowerCase()) ??
        targetBoneNames.find((t) =>
          t.toLowerCase().endsWith(rule.target.replace('ValveBiped.Bip01_', '').toLowerCase())
        );
      if (candidate) return candidate;
    }
  }
  return null;
}

export function autoMapBonesToTarget(
  sourceBones: SourceBone[],
  targetBones: SourceBone[]
): Record<number, string> {
  const targetNames = targetBones.length > 0
    ? targetBones.map((b) => b.name)
    : VALVE_BIPED_STANDARD_NAMES;

  const map: Record<number, string> = {};
  for (const sb of sourceBones) {
    const match = suggestValveBipedTarget(sb.name, targetNames);
    if (match) {
      map[sb.id] = match;
    }
  }
  return map;
}

export function buildStandardizedValveBipedModel(
  model: ParsedSourceModel,
  boneMapping: Record<number, string>
): ParsedSourceModel {
  const stdBones = createValveBipedSkeletonOnly();
  const stdNameToId = new Map<string, number>();
  stdBones.forEach((b) => stdNameToId.set(b.name, b.id));

  const srcIdToStdId = new Map<number, number>();
  const sorted = [...model.bones].sort((a, b) => a.id - b.id);

  for (const b of sorted) {
    const mappedName = boneMapping[b.id];
    if (mappedName && stdNameToId.has(mappedName)) {
      srcIdToStdId.set(b.id, stdNameToId.get(mappedName)!);
    } else if (b.parentId >= 0 && srcIdToStdId.has(b.parentId)) {
      srcIdToStdId.set(b.id, srcIdToStdId.get(b.parentId)!);
    }
  }

  const oldWorld = computeBoneWorldMatrices(model.bones);
  const newBones = stdBones.map((sb) => ({ ...sb }));
  const matchedWorldPos = new Map<number, THREE.Vector3>();

  for (const b of model.bones) {
    const mappedName = boneMapping[b.id];
    const targetStdId = mappedName ? stdNameToId.get(mappedName) : undefined;
    if (targetStdId !== undefined && oldWorld.has(b.id)) {
      matchedWorldPos.set(targetStdId, new THREE.Vector3().setFromMatrixPosition(oldWorld.get(b.id)!));
    }
  }

  const finalWorld = new Map<number, THREE.Vector3>();
  for (const nb of newBones) {
    const customW = matchedWorldPos.get(nb.id);
    if (customW) {
      finalWorld.set(nb.id, customW);
    } else if (nb.parentId >= 0 && finalWorld.has(nb.parentId)) {
      finalWorld.set(nb.id, finalWorld.get(nb.parentId)!.clone().add(new THREE.Vector3(...nb.position)));
    } else {
      finalWorld.set(nb.id, new THREE.Vector3(...nb.position));
    }
  }

  for (const nb of newBones) {
    const wPos = finalWorld.get(nb.id)!;
    const pPos = nb.parentId >= 0 ? (finalWorld.get(nb.parentId) ?? new THREE.Vector3()) : new THREE.Vector3();
    const lPos = wPos.clone().sub(pPos);
    nb.position = [lPos.x, lPos.y, lPos.z];
    nb.sourcePos = threeVecToSource(lPos.x, lPos.y, lPos.z);
  }

  const remappedMeshes = model.meshes.map((m) => {
    const vertCount = Math.floor(m.positions.length / 3);
    const nextIdx = new Uint16Array(m.skinIndices.length);
    const nextWgt = new Float32Array(m.skinWeights.length);

    for (let i = 0; i < vertCount; i++) {
      const i4 = i * 4;
      const boneAccum = new Map<number, number>();
      for (let k = 0; k < 4; k++) {
        const w = m.skinWeights[i4 + k] ?? 0;
        if (w <= 0.0001) continue;
        const oldId = m.skinIndices[i4 + k] ?? 0;
        const newId = srcIdToStdId.get(oldId) ?? 0;
        boneAccum.set(newId, (boneAccum.get(newId) ?? 0) + w);
      }
      const pairs = Array.from(boneAccum.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4);
      const sum = pairs.reduce((acc, p) => acc + p[1], 0) || 1;
      for (let k = 0; k < 4; k++) {
        nextIdx[i4 + k] = pairs[k]?.[0] ?? 0;
        nextWgt[i4 + k] = pairs[k] ? pairs[k][1] / sum : k === 0 ? 1 : 0;
      }
    }

    return {
      ...m,
      skinIndices: nextIdx,
      skinWeights: nextWgt,
    };
  });

  return {
    ...model,
    bones: newBones,
    meshes: remappedMeshes,
    warnings: model.warnings.filter((w) => !/iskeletsiz|kemik/i.test(w)),
  };
}

export interface OutfitTransferOptions {
  autoFitProportions: boolean;
  skinTransferMode: 'smart' | 'nearest_body';
  inflateOffset: number;
  hideCoveredBodyTriangles: boolean;
  targetBodygroupName: string;
}

export function getActiveCharacterMeshes(model: ParsedSourceModel): ParsedSourceMesh[] {
  const activeKeys = new Set<string>();
  const allGroupedKeys = new Set<string>();
  model.bodygroups.forEach((bg) => {
    bg.options.forEach((o) => o.meshKeys.forEach((k) => allGroupedKeys.add(k)));
    const opt = bg.options[bg.activeIndex] ?? bg.options[0];
    opt?.meshKeys.forEach((k) => activeKeys.add(k));
  });
  return model.meshes.filter((m) => {
    if (m.visible === false) return false;
    const base = m.name.replace(/_me_\d+$/, '');
    const grouped = allGroupedKeys.has(m.name) || allGroupedKeys.has(base);
    return !grouped || activeKeys.has(m.name) || activeKeys.has(base);
  });
}

function getModelVerticalAndWidthMetrics(meshes: ParsedSourceMesh[]): {
  minY: number;
  maxY: number;
  height: number;
  width: number;
  centerX: number;
  centerZ: number;
} {
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (const m of meshes) {
    const b = computeMeshBounds(m.positions);
    if (b.min[0] < minX) minX = b.min[0];
    if (b.max[0] > maxX) maxX = b.max[0];
    if (b.min[1] < minY) minY = b.min[1];
    if (b.max[1] > maxY) maxY = b.max[1];
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }

  if (!Number.isFinite(minY)) {
    return { minY: 0, maxY: 1.75, height: 1.75, width: 0.45, centerX: 0, centerZ: 0 };
  }

  return {
    minY,
    maxY,
    height: Math.max(0.2, maxY - minY),
    width: Math.max(0.15, maxX - minX),
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
  };
}

function transferWeightsFromNearestSurface(
  outfitPositions: Float32Array,
  targetMeshes: ParsedSourceMesh[]
): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const outVerts = Math.floor(outfitPositions.length / 3);
  const skinIndices = new Uint16Array(outVerts * 4);
  const skinWeights = new Float32Array(outVerts * 4);

  const tgtVerts: { x: number; y: number; z: number; idx: Uint16Array; wgt: Float32Array; offset: number }[] = [];
  for (const tm of targetMeshes) {
    const cnt = Math.floor(tm.positions.length / 3);
    const step = cnt > 25000 ? 2 : 1;
    for (let i = 0; i < cnt; i += step) {
      tgtVerts.push({
        x: tm.positions[i * 3],
        y: tm.positions[i * 3 + 1],
        z: tm.positions[i * 3 + 2],
        idx: tm.skinIndices,
        wgt: tm.skinWeights,
        offset: i * 4,
      });
    }
  }

  if (tgtVerts.length === 0) {
    for (let i = 0; i < outVerts; i++) skinWeights[i * 4] = 1;
    return { skinIndices, skinWeights };
  }

  const cellSize = 0.06;
  const grid = new Map<string, number[]>();
  const keyOf = (x: number, y: number, z: number) =>
    `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`;

  tgtVerts.forEach((v, idx) => {
    const k = keyOf(v.x, v.y, v.z);
    const arr = grid.get(k);
    if (arr) arr.push(idx);
    else grid.set(k, [idx]);
  });

  for (let i = 0; i < outVerts; i++) {
    const ox = outfitPositions[i * 3];
    const oy = outfitPositions[i * 3 + 1];
    const oz = outfitPositions[i * 3 + 2];

    const gx = Math.floor(ox / cellSize);
    const gy = Math.floor(oy / cellSize);
    const gz = Math.floor(oz / cellSize);

    let bestDistSq = Infinity;
    let bestIdx = 0;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
          if (!bucket) continue;
          for (const ti of bucket) {
            const tv = tgtVerts[ti];
            const d2 = (tv.x - ox) ** 2 + (tv.y - oy) ** 2 + (tv.z - oz) ** 2;
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              bestIdx = ti;
            }
          }
        }
      }
    }

    if (!Number.isFinite(bestDistSq)) {
      const scanStep = tgtVerts.length > 6000 ? 4 : 1;
      for (let ti = 0; ti < tgtVerts.length; ti += scanStep) {
        const tv = tgtVerts[ti];
        const d2 = (tv.x - ox) ** 2 + (tv.y - oy) ** 2 + (tv.z - oz) ** 2;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = ti;
        }
      }
    }

    const chosen = tgtVerts[bestIdx];
    const i4 = i * 4;
    for (let k = 0; k < 4; k++) {
      skinIndices[i4 + k] = chosen.idx[chosen.offset + k] ?? 0;
      skinWeights[i4 + k] = chosen.wgt[chosen.offset + k] ?? (k === 0 ? 1 : 0);
    }
  }

  return { skinIndices, skinWeights };
}

export function computeHiddenBodyTrianglesForOutfits(
  bodyMeshes: ParsedSourceMesh[],
  outfitMeshes: ParsedSourceMesh[],
  clearanceMeters = 0.018
): Map<string, number[]> {
  const result = new Map<string, number[]>();
  if (outfitMeshes.length === 0) return result;

  const cellSize = 0.04;
  const outfitVerts: { x: number; y: number; z: number }[] = [];
  const outfitGrid = new Map<string, number[]>();
  const outfitBoxes: { min: [number, number, number]; max: [number, number, number] }[] = [];

  for (const om of outfitMeshes) {
    const b = computeMeshBounds(om.positions);
    outfitBoxes.push({
      min: [b.min[0] - clearanceMeters, b.min[1] - clearanceMeters, b.min[2] - clearanceMeters],
      max: [b.max[0] + clearanceMeters, b.max[1] + clearanceMeters, b.max[2] + clearanceMeters],
    });
    const cnt = Math.floor(om.positions.length / 3);
    for (let i = 0; i < cnt; i++) {
      const x = om.positions[i * 3];
      const y = om.positions[i * 3 + 1];
      const z = om.positions[i * 3 + 2];
      const idx = outfitVerts.length;
      outfitVerts.push({ x, y, z });
      const k = `${Math.floor(x / cellSize)},${Math.floor(y / cellSize)},${Math.floor(z / cellSize)}`;
      const arr = outfitGrid.get(k);
      if (arr) arr.push(idx);
      else outfitGrid.set(k, [idx]);
    }
  }

  const maxR2 = (clearanceMeters * 1.45) ** 2;

  for (const bm of bodyMeshes) {
    if (/eye|iris|teeth|tongue|lash|brow|head|face/i.test(bm.bodypartName)) continue;

    const existing = new Set<number>(bm.hiddenTriangles ?? []);
    const triCount = Math.floor(bm.indices.length / 3);
    const newlyHidden: number[] = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = bm.indices[t * 3];
      const i1 = bm.indices[t * 3 + 1];
      const i2 = bm.indices[t * 3 + 2];

      const cx = (bm.positions[i0 * 3] + bm.positions[i1 * 3] + bm.positions[i2 * 3]) / 3;
      const cy = (bm.positions[i0 * 3 + 1] + bm.positions[i1 * 3 + 1] + bm.positions[i2 * 3 + 1]) / 3;
      const cz = (bm.positions[i0 * 3 + 2] + bm.positions[i1 * 3 + 2] + bm.positions[i2 * 3 + 2]) / 3;

      const inAnyBox = outfitBoxes.some(
        (box) =>
          cx >= box.min[0] && cx <= box.max[0] &&
          cy >= box.min[1] && cy <= box.max[1] &&
          cz >= box.min[2] && cz <= box.max[2]
      );
      if (!inAnyBox) continue;

      const gx = Math.floor(cx / cellSize);
      const gy = Math.floor(cy / cellSize);
      const gz = Math.floor(cz / cellSize);

      let nearOutfit = false;
      for (let dx = -1; dx <= 1 && !nearOutfit; dx++) {
        for (let dy = -1; dy <= 1 && !nearOutfit; dy++) {
          for (let dz = -1; dz <= 1 && !nearOutfit; dz++) {
            const bucket = outfitGrid.get(`${gx + dx},${gy + dy},${gz + dz}`);
            if (!bucket) continue;
            for (const oi of bucket) {
              const ov = outfitVerts[oi];
              const d2 = (ov.x - cx) ** 2 + (ov.y - cy) ** 2 + (ov.z - cz) ** 2;
              if (d2 <= maxR2) {
                nearOutfit = true;
                break;
              }
            }
          }
        }
      }

      if (nearOutfit && !existing.has(t)) {
        existing.add(t);
        newlyHidden.push(t);
      }
    }

    if (newlyHidden.length > 0) {
      result.set(bm.id, Array.from(existing));
    }
  }

  return result;
}

export function transferOutfitMeshesToCharacter(
  selectedIncomingMeshes: ParsedSourceMesh[],
  incomingModel: ParsedSourceModel,
  targetModel: ParsedSourceModel,
  boneMapping: Record<number, string>,
  incomingMaterialIndexToTargetIndex: Map<number, number>,
  options: OutfitTransferOptions
): ParsedSourceMesh[] {
  const targetActive = getActiveCharacterMeshes(targetModel);
  const targetAll = targetActive.length > 0 ? targetActive : targetModel.meshes;
  const targetMetrics = getModelVerticalAndWidthMetrics(targetAll);
  const incomingAllMetrics = getModelVerticalAndWidthMetrics(incomingModel.meshes);

  const targetBoneMats = computeBoneWorldMatrices(targetModel.bones);
  const targetBasis = computeCharacterBasis(targetModel.bones, targetBoneMats);
  const incomingBoneMats = computeBoneWorldMatrices(incomingModel.bones);
  const incomingBasis = computeCharacterBasis(incomingModel.bones, incomingBoneMats);

  const alignRot =
    incomingModel.bones.length >= 4 && targetModel.bones.length >= 4
      ? targetBasis.matrix.clone().multiply(incomingBasis.matrix.clone().invert())
      : new THREE.Matrix4().identity();
  const alignNormalMat = new THREE.Matrix3().getNormalMatrix(alignRot);

  const getBoneSpanY = (mats: Map<number, THREE.Matrix4>): number | null => {
    if (mats.size < 6) return null;
    let minY = Infinity;
    let maxY = -Infinity;
    mats.forEach((m) => {
      const y = m.elements[13];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    });
    const span = maxY - minY;
    return Number.isFinite(span) && span > 0.3 ? span : null;
  };

  const targetBoneSpan = getBoneSpanY(targetBoneMats);
  const incomingBoneSpan = getBoneSpanY(incomingBoneMats);

  const scaleY = options.autoFitProportions
    ? Math.max(
        0.45,
        Math.min(
          2.2,
          targetBoneSpan && incomingBoneSpan
            ? targetBoneSpan / incomingBoneSpan
            : targetMetrics.height / incomingAllMetrics.height
        )
      )
    : 1.0;

  const targetNameToId = new Map<string, number>();
  targetModel.bones.forEach((b) => targetNameToId.set(b.name, b.id));

  const srcBoneToTgtId = new Map<number, number>();
  const sortedInBones = [...incomingModel.bones].sort((a, b) => a.id - b.id);
  for (const sb of sortedInBones) {
    const mappedName = boneMapping[sb.id];
    if (mappedName && targetNameToId.has(mappedName)) {
      srcBoneToTgtId.set(sb.id, targetNameToId.get(mappedName)!);
    } else if (sb.parentId >= 0 && srcBoneToTgtId.has(sb.parentId)) {
      srcBoneToTgtId.set(sb.id, srcBoneToTgtId.get(sb.parentId)!);
    }
  }

  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  return selectedIncomingMeshes.map((src, idx) => {
    const vertCount = Math.floor(src.positions.length / 3);
    const outPos = new Float32Array(src.positions.length);
    const outNorm = new Float32Array(src.normals.length);

    for (let i = 0; i < vertCount; i++) {
      vPos.set(
        src.positions[i * 3] - incomingAllMetrics.centerX,
        src.positions[i * 3 + 1] - incomingAllMetrics.minY,
        src.positions[i * 3 + 2] - incomingAllMetrics.centerZ
      );
      vPos.applyMatrix4(alignRot);
      vPos.multiplyScalar(scaleY);
      outPos[i * 3] = vPos.x + targetMetrics.centerX;
      outPos[i * 3 + 1] = vPos.y + targetMetrics.minY;
      outPos[i * 3 + 2] = vPos.z + targetMetrics.centerZ;

      vNorm.set(src.normals[i * 3], src.normals[i * 3 + 1], src.normals[i * 3 + 2])
        .applyMatrix3(alignNormalMat)
        .normalize();
      outNorm[i * 3] = vNorm.x;
      outNorm[i * 3 + 1] = vNorm.y;
      outNorm[i * 3 + 2] = vNorm.z;
    }

    let finalSkinIndices: Uint16Array;
    let finalSkinWeights: Float32Array;

    const canRetargetDirectly =
      options.skinTransferMode === 'smart' &&
      srcBoneToTgtId.size >= 4 &&
      src.skinWeights.length === vertCount * 4;

    if (canRetargetDirectly) {
      finalSkinIndices = new Uint16Array(vertCount * 4);
      finalSkinWeights = new Float32Array(vertCount * 4);
      for (let i = 0; i < vertCount; i++) {
        const i4 = i * 4;
        const accum = new Map<number, number>();
        for (let k = 0; k < 4; k++) {
          const w = src.skinWeights[i4 + k] ?? 0;
          if (w <= 0.0001) continue;
          const mappedId = srcBoneToTgtId.get(src.skinIndices[i4 + k] ?? 0) ?? 0;
          accum.set(mappedId, (accum.get(mappedId) ?? 0) + w);
        }
        const pairs = Array.from(accum.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
        const sum = pairs.reduce((s, p) => s + p[1], 0) || 1;
        for (let k = 0; k < 4; k++) {
          finalSkinIndices[i4 + k] = pairs[k]?.[0] ?? 0;
          finalSkinWeights[i4 + k] = pairs[k] ? pairs[k][1] / sum : k === 0 ? 1 : 0;
        }
      }
    } else {
      const transferred = transferWeightsFromNearestSurface(outPos, targetAll);
      finalSkinIndices = transferred.skinIndices;
      finalSkinWeights = transferred.skinWeights;
    }

    const mappedMatIdx = incomingMaterialIndexToTargetIndex.get(src.materialIndex) ?? 0;
    const meshKey = `outfit_${Date.now()}_${idx}`;

    return {
      id: meshKey,
      name: meshKey,
      bodypartName: src.bodypartName,
      materialIndex: mappedMatIdx,
      positions: outPos,
      normals: outNorm,
      uvs: new Float32Array(src.uvs),
      indices: new Uint32Array(src.indices),
      skinIndices: finalSkinIndices,
      skinWeights: finalSkinWeights,
      visible: true,
      inflateOffset: options.inflateOffset,
    };
  });
}
