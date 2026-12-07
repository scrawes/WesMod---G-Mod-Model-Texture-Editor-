import * as THREE from 'three';
import { CustomMeshPayload, ParsedSourceMesh, ParsedSourceModel, SourceBone } from '../types/gmod';
import { computeBoneWorldMatrices } from './smdCodec';

export type PlacementSlot =
  | 'auto'
  | 'face_mask'
  | 'glasses'
  | 'hat'
  | 'hair'
  | 'neck'
  | 'back_cape'
  | 'torso'
  | 'right_hand'
  | 'left_hand'
  | 'raw_world';

export interface AutoPlacementResult {
  targetBoneName: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  suggestedBodygroupName: string;
  note: string;
}

export interface CharacterBasis {
  left: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  matrix: THREE.Matrix4;
  autoYaw: number;
}

export function computeMeshBounds(positions: Float32Array): {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
} {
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
      min: [0, 0, 0],
      max: [0.1, 0.1, 0.1],
      center: [0, 0, 0],
      size: [0.1, 0.1, 0.1],
    };
  }

  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

export function computeCharacterBasis(
  bones: SourceBone[],
  boneMatsInput?: Map<number, THREE.Matrix4>
): CharacterBasis {
  const up = new THREE.Vector3(0, 1, 0);
  const fallbackLeft = new THREE.Vector3(1, 0, 0);
  const fallbackForward = new THREE.Vector3(0, 0, 1);

  if (bones.length === 0) {
    const matrix = new THREE.Matrix4().makeBasis(fallbackLeft, up, fallbackForward);
    return { left: fallbackLeft, up, forward: fallbackForward, matrix, autoYaw: 0 };
  }

  const boneMats = boneMatsInput ?? computeBoneWorldMatrices(bones);

  const pairMatchSets: { left: RegExp; right: RegExp }[] = [
    {
      left: /(bip01_l_thigh|thigh_l\b|hip_l\b|bip_hip_l|leg_upper_l|left.*upleg|left.*thigh|\bl_thigh\b)/i,
      right: /(bip01_r_thigh|thigh_r\b|hip_r\b|bip_hip_r|leg_upper_r|right.*upleg|right.*thigh|\br_thigh\b)/i,
    },
    {
      left: /(bip01_l_upperarm|upperarm_l\b|upper_arm_l|arm_upper_l|left.*arm|\bl_upperarm\b)/i,
      right: /(bip01_r_upperarm|upperarm_r\b|upper_arm_r|arm_upper_r|right.*arm|\br_upperarm\b)/i,
    },
    {
      left: /(bip01_l_clavicle|clavicle_l\b|collar_l\b|shoulder_l\b|left.*shoulder|left.*clavicle|\bl_clavicle\b)/i,
      right: /(bip01_r_clavicle|clavicle_r\b|collar_r\b|shoulder_r\b|right.*shoulder|right.*clavicle|\br_clavicle\b)/i,
    },
    {
      left: /(bip01_l_hand|hand_l\b|left.*hand|\bl_hand\b)/i,
      right: /(bip01_r_hand|hand_r\b|right.*hand|\br_hand\b)/i,
    },
    {
      left: /(bip01_l_foot|foot_l\b|left.*foot|\bl_foot\b)/i,
      right: /(bip01_r_foot|foot_r\b|right.*foot|\br_foot\b)/i,
    },
  ];

  const accumLeft = new THREE.Vector3();
  const lVec = new THREE.Vector3();
  const rVec = new THREE.Vector3();
  let foundPairs = 0;

  for (const pair of pairMatchSets) {
    const lBone = bones.find((b) => pair.left.test(b.name));
    const rBone = bones.find((b) => pair.right.test(b.name));
    if (lBone && rBone) {
      const lMat = boneMats.get(lBone.id);
      const rMat = boneMats.get(rBone.id);
      if (lMat && rMat) {
        lVec.setFromMatrixPosition(lMat);
        rVec.setFromMatrixPosition(rMat);
        const diff = lVec.clone().sub(rVec);
        diff.y = 0;
        if (diff.lengthSq() > 0.002) {
          accumLeft.add(diff.normalize());
          foundPairs++;
          if (foundPairs >= 2) break;
        }
      }
    }
  }

  const left =
    foundPairs > 0 && accumLeft.lengthSq() > 0.001
      ? accumLeft.normalize()
      : fallbackLeft.clone();
  const forward = new THREE.Vector3().crossVectors(left, up).normalize();
  const matrix = new THREE.Matrix4().makeBasis(left, up, forward);

  const rawYaw = -Math.atan2(forward.x, forward.z);
  const cardinal = Math.round(rawYaw / (Math.PI / 2)) * (Math.PI / 2);
  const autoYaw = Math.abs(rawYaw - cardinal) < 0.4 ? cardinal : rawYaw;

  return { left, up, forward, matrix, autoYaw };
}

interface RegionBounds {
  center: THREE.Vector3;
  width: number;
  height: number;
  depth: number;
  frontOffset: number;
  backOffset: number;
  topOffset: number;
  bottomOffset: number;
}

function getActiveModelMeshes(model?: ParsedSourceModel, rawMeshes?: ParsedSourceMesh[]): ParsedSourceMesh[] {
  if (!model) return rawMeshes ?? [];
  const activeMeshKeys = new Set<string>();
  const allGroupedKeys = new Set<string>();
  model.bodygroups.forEach((bg) => {
    bg.options.forEach((opt) => opt.meshKeys.forEach((k) => allGroupedKeys.add(k)));
    const activeOpt = bg.options[bg.activeIndex] ?? bg.options[0];
    activeOpt?.meshKeys.forEach((k) => activeMeshKeys.add(k));
  });

  return model.meshes.filter((m) => {
    if (m.visible === false) return false;
    const baseKey = m.name.replace(/_me_\d+$/, '');
    const isGrouped = allGroupedKeys.has(m.name) || allGroupedKeys.has(baseKey);
    return !isGrouped || activeMeshKeys.has(m.name) || activeMeshKeys.has(baseKey);
  });
}

function buildRegionFromVertices(pts: THREE.Vector3[], basis: CharacterBasis): RegionBounds | null {
  if (pts.length < 6) return null;
  let minL = Infinity, maxL = -Infinity;
  let minU = Infinity, maxU = -Infinity;
  let minF = Infinity, maxF = -Infinity;

  for (const v of pts) {
    const l = v.dot(basis.left);
    const u = v.dot(basis.up);
    const f = v.dot(basis.forward);
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (f < minF) minF = f;
    if (f > maxF) maxF = f;
  }

  if (!Number.isFinite(minL)) return null;

  const cL = (minL + maxL) * 0.5;
  const cU = (minU + maxU) * 0.5;
  const cF = (minF + maxF) * 0.5;

  const center = new THREE.Vector3()
    .addScaledVector(basis.left, cL)
    .addScaledVector(basis.up, cU)
    .addScaledVector(basis.forward, cF);

  return {
    center,
    width: Math.max(0.06, maxL - minL),
    height: Math.max(0.06, maxU - minU),
    depth: Math.max(0.06, maxF - minF),
    frontOffset: maxF - cF,
    backOffset: minF - cF,
    topOffset: maxU - cU,
    bottomOffset: minU - cU,
  };
}

function computeBoneRegionBounds(
  meshes: ParsedSourceMesh[],
  boneId: number,
  bones: SourceBone[],
  boneWorldPos: THREE.Vector3,
  basis: CharacterBasis
): RegionBounds | null {
  if (meshes.length === 0) return null;

  const targetIds = new Set<number>([boneId]);
  const targetBoneName = bones.find((b) => b.id === boneId)?.name ?? '';
  const isHeadBone = /head/i.test(targetBoneName);
  const isNeckBone = /neck/i.test(targetBoneName);
  const isTorsoBone = /spine|pelvis|chest/i.test(targetBoneName);

  if (isHeadBone || isNeckBone) {
    bones.forEach((b) => {
      if (b.parentId === boneId || /head|jaw|face|eye/i.test(b.name)) {
        targetIds.add(b.id);
      }
    });
  } else if (isTorsoBone) {
    bones.forEach((b) => {
      if (/spine|chest|pelvis/i.test(b.name)) {
        targetIds.add(b.id);
      }
    });
  }

  // 1) Try skin-weighted vertices matching target bone(s)
  const weightedPts: THREE.Vector3[] = [];
  for (const m of meshes) {
    const vertCount = Math.floor(m.positions.length / 3);
    for (let i = 0; i < vertCount; i++) {
      const b0 = m.skinIndices[i * 4] ?? -1;
      const w0 = m.skinWeights[i * 4] ?? 0;
      if (!targetIds.has(b0) || w0 < 0.25) continue;
      weightedPts.push(new THREE.Vector3(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]));
    }
  }

  // Sanity check: ignore wild skin outliers if width/depth exploded > 0.65m on a head bone
  const weightedRegion = buildRegionFromVertices(weightedPts, basis);
  if (weightedRegion && (!isHeadBone || (weightedRegion.width < 0.45 && weightedRegion.depth < 0.45))) {
    return weightedRegion;
  }

  // 2) Spatial fallback around the bone's actual 3D position (always works even if skinIndices are empty/remapped)
  const boneL = boneWorldPos.dot(basis.left);
  const boneU = boneWorldPos.dot(basis.up);
  const boneF = boneWorldPos.dot(basis.forward);
  const spatialPts: THREE.Vector3[] = [];

  for (const m of meshes) {
    const vertCount = Math.floor(m.positions.length / 3);
    for (let i = 0; i < vertCount; i++) {
      const vx = m.positions[i * 3];
      const vy = m.positions[i * 3 + 1];
      const vz = m.positions[i * 3 + 2];
      const pt = new THREE.Vector3(vx, vy, vz);
      const dL = pt.dot(basis.left) - boneL;
      const dU = pt.dot(basis.up) - boneU;
      const dF = pt.dot(basis.forward) - boneF;

      if (isHeadBone || isNeckBone) {
        if (Math.abs(dL) <= 0.14 && dU >= -0.04 && dU <= 0.26 && Math.abs(dF) <= 0.16) {
          spatialPts.push(pt);
        }
      } else if (isTorsoBone) {
        if (Math.abs(dL) <= 0.24 && dU >= -0.25 && dU <= 0.28 && Math.abs(dF) <= 0.22) {
          spatialPts.push(pt);
        }
      } else {
        if (Math.abs(dL) <= 0.14 && Math.abs(dU) <= 0.14 && Math.abs(dF) <= 0.14) {
          spatialPts.push(pt);
        }
      }
    }
  }

  return buildRegionFromVertices(spatialPts, basis);
}

export function inferDominantBoneName(mesh: ParsedSourceMesh, bones: SourceBone[]): string | null {
  if (mesh.skinIndices.length === 0 || bones.length === 0) return null;
  const counts = new Map<number, number>();
  for (let i = 0; i < mesh.skinIndices.length; i += 4) {
    const bId = mesh.skinIndices[i];
    const w = mesh.skinWeights[i] ?? 1;
    if (w > 0.2) {
      counts.set(bId, (counts.get(bId) ?? 0) + w);
    }
  }
  let bestId = -1;
  let bestWeight = -1;
  for (const [id, w] of counts.entries()) {
    if (w > bestWeight) {
      bestWeight = w;
      bestId = id;
    }
  }
  return bones.find((b) => b.id === bestId)?.name ?? null;
}

function findBestBone(bones: SourceBone[], patterns: RegExp[], fallback?: string): string {
  for (const p of patterns) {
    const found = bones.find((b) => p.test(b.name));
    if (found) return found.name;
  }
  return fallback ?? bones[0]?.name ?? 'ValveBiped.Bip01_Head1';
}

export function inferSlotFromName(name: string, preferredBoneName?: string): PlacementSlot {
  const lower = name.toLowerCase();
  if (/glass|gozluk|gözlük|goggle|eyewear|spec/.test(lower)) return 'glasses';
  if (/mask|maske|visor|olum|death|respirator|bandana/.test(lower)) return 'face_mask';
  if (/hat|sapka|şapka|beret|helm|crown|cap\b|sorting|secmen|seçmen|wizard_hat/.test(lower)) return 'hat';
  if (/hair|sac|saç|beard|sakal|wig|peruk|hood|kapuson|kapüşon/.test(lower)) return 'hair';
  if (/scarf|atki|atkı|neck|boyun|collar|yaka|tie|kravat|necklace|kolye/.test(lower)) return 'neck';
  if (/cape|pelerin|cloak|bag|canta|çanta|backpack|wing|kanat|quiver|broom|supurge|süpürge/.test(lower)) return 'back_cape';
  if (/robe|cubbe|cübbe|coat|palto|vest|yelek|shirt|kiyafet|kıyafet|torso|chest|sweater|suit|armor|zirh|zırh|jacket|ceket/.test(lower)) return 'torso';
  if (/wand|asa|stick|staff|sword|kilic|kılıç|r_hand|right_hand|sag_el/.test(lower)) return 'right_hand';
  if (/l_hand|left_hand|sol_el|shield|kalkan/.test(lower)) return 'left_hand';

  // If filename has no recognizable hint, infer from currently selected bone in the studio!
  if (preferredBoneName) {
    if (/head/i.test(preferredBoneName)) return 'face_mask';
    if (/neck/i.test(preferredBoneName)) return 'neck';
    if (/spine|pelvis/i.test(preferredBoneName)) return 'torso';
    if (/r_hand/i.test(preferredBoneName)) return 'right_hand';
    if (/l_hand/i.test(preferredBoneName)) return 'left_hand';
  }
  return 'face_mask';
}

function getBoneForSlot(slot: PlacementSlot, bones: SourceBone[], fallbackBone?: string): string {
  switch (slot) {
    case 'face_mask':
    case 'glasses':
    case 'hat':
    case 'hair':
      return findBestBone(bones, [/bip01_head1\b/i, /\bhead1?\b/i, /head/i], fallbackBone);
    case 'neck':
      return findBestBone(bones, [/bip01_neck1?\b/i, /neck/i, /spine4/i], fallbackBone);
    case 'back_cape':
    case 'torso':
      return findBestBone(bones, [/bip01_spine2\b/i, /spine2|spine1|chest/i, /pelvis/i], fallbackBone);
    case 'right_hand':
      return findBestBone(bones, [/bip01_r_hand\b/i, /r_hand|hand_r|righthand/i], fallbackBone);
    case 'left_hand':
      return findBestBone(bones, [/bip01_l_hand\b/i, /l_hand|hand_l|lefthand/i], fallbackBone);
    default:
      return fallbackBone && bones.some((b) => b.name === fallbackBone)
        ? fallbackBone
        : findBestBone(bones, [/bip01_head1\b/i, /head/i]);
  }
}

export function inferBodygroupNameFromName(name: string): string {
  const lower = name.toLowerCase();
  if (/hat|sapka|şapka|hood|cap|beret|helm/.test(lower)) return 'Şapka';
  if (/cape|pelerin|cloak/.test(lower)) return 'Cape';
  if (/face|yuz|yüz|head|kafa/.test(lower)) return 'Kafa / Yüz';
  if (/hair|sac|saç|beard|sakal/.test(lower)) return 'Saç';
  if (/robe|cubbe|cübbe|coat|shirt|sweater|vest|kiyafet|kıyafet|suit|uniform/.test(lower)) return 'Kıyafet';
  if (/glass|gozluk|gözlük|scarf|atki|atkı|mask|maske|visor|wand|asa|bag|holster/.test(lower)) return 'Aksesuar';
  return 'Ekstra';
}

function getTargetMaxSizeForSlot(slot: PlacementSlot): number {
  switch (slot) {
    case 'glasses':
      return 0.15;
    case 'face_mask':
      return 0.17;
    case 'hat':
    case 'hair':
      return 0.27;
    case 'neck':
      return 0.25;
    case 'right_hand':
    case 'left_hand':
      return 0.34;
    case 'back_cape':
      return 0.85;
    case 'torso':
      return 0.55;
    default:
      return 0.24;
  }
}

function toBoneLocalTransform(
  worldPos: THREE.Vector3,
  worldRotMatrix: THREE.Matrix4,
  boneWorld: THREE.Matrix4
): { position: [number, number, number]; rotation: [number, number, number] } {
  const invBone = boneWorld.clone().invert();
  const localPos = worldPos.clone().applyMatrix4(invBone);

  const boneRotOnly = new THREE.Matrix4().extractRotation(boneWorld);
  const invBoneRot = boneRotOnly.clone().invert();
  const targetRotOnly = new THREE.Matrix4().extractRotation(worldRotMatrix);
  const localRotMat = invBoneRot.multiply(targetRotOnly);
  const euler = new THREE.Euler().setFromRotationMatrix(localRotMat, 'XYZ');

  return {
    position: [
      Number(localPos.x.toFixed(4)),
      Number(localPos.y.toFixed(4)),
      Number(localPos.z.toFixed(4)),
    ],
    rotation: [
      Number(THREE.MathUtils.radToDeg(euler.x).toFixed(1)),
      Number(THREE.MathUtils.radToDeg(euler.y).toFixed(1)),
      Number(THREE.MathUtils.radToDeg(euler.z).toFixed(1)),
    ],
  };
}

export function rotateLocalRotationAroundWorldUp(
  currentRotationDeg: [number, number, number],
  boneWorld: THREE.Matrix4,
  deltaYawDeg: number
): [number, number, number] {
  const boneRotOnly = new THREE.Matrix4().extractRotation(boneWorld);
  const invBoneRot = boneRotOnly.clone().invert();
  const localRot = new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler(
      THREE.MathUtils.degToRad(currentRotationDeg[0]),
      THREE.MathUtils.degToRad(currentRotationDeg[1]),
      THREE.MathUtils.degToRad(currentRotationDeg[2]),
      'XYZ'
    )
  );
  const currentWorldRot = boneRotOnly.clone().multiply(localRot);
  const yawMat = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(deltaYawDeg));
  const nextWorldRot = yawMat.multiply(currentWorldRot);
  const nextLocalRot = invBoneRot.multiply(nextWorldRot);
  const euler = new THREE.Euler().setFromRotationMatrix(nextLocalRot, 'XYZ');

  return [
    Number(THREE.MathUtils.radToDeg(euler.x).toFixed(1)),
    Number(THREE.MathUtils.radToDeg(euler.y).toFixed(1)),
    Number(THREE.MathUtils.radToDeg(euler.z).toFixed(1)),
  ];
}

export function computeAutoPlacement(
  payload: CustomMeshPayload,
  bones: SourceBone[],
  preferredBoneName?: string,
  replaceTargetMesh?: ParsedSourceMesh,
  modelOrMeshes?: ParsedSourceModel | ParsedSourceMesh[],
  incomingBones?: SourceBone[],
  forcedSlot: PlacementSlot = 'auto'
): AutoPlacementResult {
  const boneMats = computeBoneWorldMatrices(bones);
  const charBasis = computeCharacterBasis(bones, boneMats);
  const activeMeshes = Array.isArray(modelOrMeshes)
    ? modelOrMeshes.filter((m) => m.visible !== false)
    : getActiveModelMeshes(modelOrMeshes);

  const slot: PlacementSlot =
    forcedSlot !== 'auto'
      ? forcedSlot
      : inferSlotFromName(
          replaceTargetMesh ? replaceTargetMesh.bodypartName : payload.name,
          preferredBoneName
        );

  const suggestedBodygroupName = inferBodygroupNameFromName(
    replaceTargetMesh ? replaceTargetMesh.bodypartName : payload.name
  );

  const targetBoneName = replaceTargetMesh
    ? (inferDominantBoneName(replaceTargetMesh, bones) ??
        getBoneForSlot(slot, bones, preferredBoneName))
    : getBoneForSlot(slot, bones, preferredBoneName);

  const bone = bones.find((b) => b.name === targetBoneName) ?? bones[0];
  const boneId = bone?.id ?? 0;
  const boneWorld = bone ? (boneMats.get(boneId) ?? new THREE.Matrix4()) : new THREE.Matrix4();
  const boneWorldPos = new THREE.Vector3().setFromMatrixPosition(boneWorld);

  let desiredWorldRot: THREE.Matrix4;
  if (incomingBones && incomingBones.length > 0) {
    const inBasis = computeCharacterBasis(incomingBones);
    desiredWorldRot = charBasis.matrix.clone().multiply(inBasis.matrix.clone().invert());
  } else if (payload.format === 'glb' || payload.format === 'obj') {
    desiredWorldRot = charBasis.matrix.clone();
  } else {
    desiredWorldRot = new THREE.Matrix4().identity();
  }

  const localBounds = computeMeshBounds(payload.positions);
  const localMaxDim = Math.max(localBounds.size[0], localBounds.size[1], localBounds.size[2]) || 0.2;

  // 1) Explicit "raw_world" OR replacing an existing mesh
  if (replaceTargetMesh && forcedSlot === 'auto') {
    const oldBounds = computeMeshBounds(replaceTargetMesh.positions);
    const oldMaxDim = Math.max(oldBounds.size[0], oldBounds.size[1], oldBounds.size[2]) || 0.2;
    const fitScale = Math.max(0.15, Math.min(4.0, oldMaxDim / localMaxDim));

    const worldCenter = new THREE.Vector3(...oldBounds.center);
    const localTr = toBoneLocalTransform(worldCenter, desiredWorldRot, boneWorld);

    return {
      targetBoneName: bone?.name ?? targetBoneName,
      position: localTr.position,
      rotation: localTr.rotation,
      scale: [Number(fitScale.toFixed(3)), Number(fitScale.toFixed(3)), Number(fitScale.toFixed(3))],
      suggestedBodygroupName,
      note: `Değiştirilen parçanın (${replaceTargetMesh.bodypartName}) konum ve yönüne oturtuldu.`,
    };
  }

  if ((forcedSlot === 'raw_world' || (forcedSlot === 'auto' && payload.isWorldPosed)) && payload.rawCenter) {
    const worldCenter = new THREE.Vector3(...payload.rawCenter);
    const localTr = toBoneLocalTransform(worldCenter, desiredWorldRot, boneWorld);
    return {
      targetBoneName: bone?.name ?? targetBoneName,
      position: localTr.position,
      rotation: localTr.rotation,
      scale: [1, 1, 1],
      suggestedBodygroupName,
      note: 'Orijinal karakter dünya koordinatlarına oturtuldu.',
    };
  }

  // 2) Anatomical slot placement using actual active vertex region around the bone
  const region = computeBoneRegionBounds(activeMeshes, boneId, bones, boneWorldPos, charBasis);

  let scale = 1.0;
  const targetMax = getTargetMaxSizeForSlot(slot);
  if (region && (slot === 'face_mask' || slot === 'glasses')) {
    const targetW = Math.max(0.12, Math.min(0.24, region.width * 0.92));
    const propW = Math.max(0.02, localBounds.size[0], localBounds.size[2]);
    scale = Math.max(0.1, Math.min(4.0, targetW / propW));
  } else if (region && (slot === 'hat' || slot === 'hair')) {
    const targetW = Math.max(0.15, Math.min(0.34, region.width * 1.12));
    const propW = Math.max(0.02, localBounds.size[0], localBounds.size[2]);
    scale = Math.max(0.1, Math.min(4.0, targetW / propW));
  } else if (localMaxDim < 0.04 || localMaxDim > 1.6 || Math.abs(localMaxDim - targetMax) / targetMax > 0.55) {
    scale = Math.max(0.1, Math.min(4.0, targetMax / localMaxDim));
  }

  const scaledHeight = localBounds.size[1] * scale;
  const scaledDepth = Math.min(localBounds.size[0], localBounds.size[2]) * scale;
  const baseCenter = region
    ? region.center.clone()
    : boneWorldPos.clone().addScaledVector(charBasis.up, slot === 'hat' || slot === 'face_mask' || slot === 'glasses' ? 0.09 : 0);

  let targetWorldPos = baseCenter.clone();
  const frontOff = region ? region.frontOffset : 0.10;
  const backOff = region ? region.backOffset : -0.10;
  const topOff = region ? region.topOffset : 0.11;
  const rHeight = region ? region.height : 0.22;

  switch (slot) {
    case 'face_mask':
      targetWorldPos = baseCenter
        .clone()
        .addScaledVector(charBasis.up, -rHeight * 0.03)
        .addScaledVector(charBasis.forward, frontOff - scaledDepth * 0.18);
      break;
    case 'glasses':
      targetWorldPos = baseCenter
        .clone()
        .addScaledVector(charBasis.up, rHeight * 0.07)
        .addScaledVector(charBasis.forward, frontOff - scaledDepth * 0.2);
      break;
    case 'hat':
      targetWorldPos = baseCenter
        .clone()
        .addScaledVector(charBasis.up, topOff + scaledHeight * 0.14);
      break;
    case 'hair':
      targetWorldPos = baseCenter
        .clone()
        .addScaledVector(charBasis.up, rHeight * 0.08);
      break;
    case 'neck':
      targetWorldPos = boneWorldPos.clone().addScaledVector(charBasis.up, 0.02);
      break;
    case 'back_cape':
      targetWorldPos = baseCenter
        .clone()
        .addScaledVector(charBasis.up, -rHeight * 0.12)
        .addScaledVector(charBasis.forward, backOff - scaledDepth * 0.35);
      break;
    case 'torso':
      targetWorldPos = baseCenter.clone();
      break;
    case 'right_hand':
    case 'left_hand':
      targetWorldPos = boneWorldPos
        .clone()
        .addScaledVector(charBasis.forward, 0.04)
        .addScaledVector(charBasis.up, 0.02);
      break;
  }

  const localTr = toBoneLocalTransform(targetWorldPos, desiredWorldRot, boneWorld);

  const slotLabels: Record<PlacementSlot, string> = {
    auto: 'Otomatik',
    face_mask: 'Yüz Önü (Maske)',
    glasses: 'Göz Hizası (Gözlük)',
    hat: 'Kafa Üstü (Şapka)',
    hair: 'Saç / Kapüşon',
    neck: 'Boyun / Atkı',
    back_cape: 'Sırt / Pelerin',
    torso: 'Gövde / Kıyafet',
    right_hand: 'Sağ El',
    left_hand: 'Sol El',
    raw_world: 'Orijinal Konum',
  };

  return {
    targetBoneName: bone?.name ?? targetBoneName,
    position: localTr.position,
    rotation: localTr.rotation,
    scale: [Number(scale.toFixed(3)), Number(scale.toFixed(3)), Number(scale.toFixed(3))],
    suggestedBodygroupName,
    note: `${slotLabels[slot]} → ${bone?.name.replace('ValveBiped.Bip01_', '') ?? 'Kemik'} üzerine yerleştirildi.`,
  };
}
