import * as THREE from 'three';
import { PosePreset, SourceBone } from '../types/gmod';
import { computeBoneWorldMatrices } from './smdCodec';

export interface PoseComputationResult {
  boneWorldMats: Map<number, THREE.Matrix4>;
  skinMatrices: Map<number, THREE.Matrix4>;
}

const _qDelta = new THREE.Quaternion();
const _axisVec = new THREE.Vector3();
const _localPos = new THREE.Vector3();
const _localQuat = new THREE.Quaternion();
const _oneScale = new THREE.Vector3(1, 1, 1);

function resolveBonePoseEulerDeg(
  boneName: string,
  pose: PosePreset,
  t: number
): [number, number, number] {
  if (pose === 'bind') return [0, 0, 0];

  const isL = /(\bl_|_l\b|left)/i.test(boneName);
  const isR = /(\br_|_r\b|right)/i.test(boneName);
  const side = isL ? 1 : isR ? -1 : 0;

  const isUpperArm = /upperarm|upper_arm|arm_upper/i.test(boneName);
  const isForeArm = /forearm|lowerarm|lower_arm/i.test(boneName);
  const isClavicle = /clavicle|collar|shoulder/i.test(boneName);
  const isThigh = /thigh|upleg|leg_upper/i.test(boneName);
  const isCalf = /calf|shin|knee|leg_lower/i.test(boneName);
  const isFoot = /\bfoot|ankle/i.test(boneName);
  const isPelvis = /pelvis|hips?\b/i.test(boneName);
  const isSpine = /spine/i.test(boneName);
  const isHead = /head/i.test(boneName);

  if (pose === 'tpose') {
    if (isClavicle) return [0, 0, side * 12];
    if (isUpperArm) return [0, 0, side * 42];
    if (isForeArm) return [0, 0, side * 6];
    return [0, 0, 0];
  }

  if (pose === 'apose') {
    if (isUpperArm) return [0, 0, side * 16];
    if (isForeArm) return [6, 0, side * 5];
    return [0, 0, 0];
  }

  if (pose === 'arms_up') {
    if (isClavicle) return [0, 0, side * 22];
    if (isUpperArm) return [-12, 0, side * 110];
    if (isForeArm) return [-16, 0, side * 12];
    if (isHead) return [-6, 0, 0];
    return [0, 0, 0];
  }

  if (pose === 'crouch') {
    if (isSpine) return [11, 0, 0];
    if (isHead) return [-16, 0, 0];
    if (isThigh) return [-68, 0, side * 6];
    if (isCalf) return [112, 0, 0];
    if (isFoot) return [-38, 0, 0];
    if (isUpperArm) return [22, 0, side * -12];
    if (isForeArm) return [-48, 0, 0];
    return [0, 0, 0];
  }

  // 'walk' continuous cycle
  const phase = t * 4.2;
  const swing = Math.sin(phase);
  const swingOpp = Math.sin(phase + Math.PI);

  if (isPelvis) return [Math.abs(Math.cos(phase)) * 2.5, Math.sin(phase) * 3.5, 0];
  if (isSpine) return [4, -Math.sin(phase) * 2.5, 0];
  if (isHead) return [-3, Math.sin(phase) * 1.5, 0];

  if (isL) {
    if (isThigh) return [swing * 28, 0, 3];
    if (isCalf) return [Math.max(0, -swing * 42) + 8, 0, 0];
    if (isFoot) return [-swing * 12, 0, 0];
    if (isUpperArm) return [swingOpp * 22, 0, -10];
    if (isForeArm) return [-Math.max(10, 22 - swingOpp * 16), 0, 0];
  }
  if (isR) {
    if (isThigh) return [swingOpp * 28, 0, -3];
    if (isCalf) return [Math.max(0, -swingOpp * 42) + 8, 0, 0];
    if (isFoot) return [-swingOpp * 12, 0, 0];
    if (isUpperArm) return [swing * 22, 0, 10];
    if (isForeArm) return [-Math.max(10, 22 - swing * 16), 0, 0];
  }

  return [0, 0, 0];
}

export function computePosedBoneTransforms(
  bones: SourceBone[],
  pose: PosePreset,
  animTime: number,
  basisForward?: THREE.Vector3,
  basisLeft?: THREE.Vector3
): PoseComputationResult {
  const bindMats = computeBoneWorldMatrices(bones);
  const skinMatrices = new Map<number, THREE.Matrix4>();

  if (pose === 'bind' || bones.length === 0) {
    for (const b of bones) {
      skinMatrices.set(b.id, new THREE.Matrix4());
    }
    return { boneWorldMats: bindMats, skinMatrices };
  }

  const leftAxis = (basisLeft ?? new THREE.Vector3(1, 0, 0)).clone().normalize();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const fwdAxis = (basisForward ?? new THREE.Vector3(0, 0, 1)).clone().normalize();

  const posedWorldMats = new Map<number, THREE.Matrix4>();
  const sorted = [...bones].sort((a, b) => a.id - b.id);

  let rootDropY = 0;
  if (pose === 'crouch') {
    rootDropY = -0.34;
  } else if (pose === 'walk') {
    rootDropY = -Math.abs(Math.sin(animTime * 4.2)) * 0.025;
  }

  for (const b of sorted) {
    const parentBind = b.parentId >= 0 ? bindMats.get(b.parentId) : undefined;
    const parentPosed = b.parentId >= 0 ? posedWorldMats.get(b.parentId) : undefined;

    _localPos.set(...b.position);
    _localQuat.set(...b.quaternion);

    const [degPitch, degYaw, degRoll] = resolveBonePoseEulerDeg(b.name, pose, animTime);
    const hasDelta = Math.abs(degPitch) > 0.01 || Math.abs(degYaw) > 0.01 || Math.abs(degRoll) > 0.01;

    const baseLocal = new THREE.Matrix4().compose(_localPos, _localQuat, _oneScale);
    const parentBindRot = parentBind ? new THREE.Matrix4().extractRotation(parentBind) : new THREE.Matrix4();
    const bindBoneWorldRot = parentBindRot.clone().multiply(new THREE.Matrix4().extractRotation(baseLocal));
    const invBindRot = bindBoneWorldRot.clone().invert();

    let worldMat: THREE.Matrix4;
    if (parentPosed) {
      worldMat = parentPosed.clone().multiply(baseLocal);
    } else {
      worldMat = baseLocal.clone();
      if (rootDropY !== 0) {
        const dropMat = new THREE.Matrix4().makeTranslation(0, rootDropY, 0);
        worldMat.premultiply(dropMat);
      }
    }

    if (hasDelta) {
      const qPitch = new THREE.Quaternion().setFromAxisAngle(
        _axisVec.copy(leftAxis),
        THREE.MathUtils.degToRad(degPitch)
      );
      const qYaw = new THREE.Quaternion().setFromAxisAngle(
        upAxis,
        THREE.MathUtils.degToRad(degYaw)
      );
      const qRoll = new THREE.Quaternion().setFromAxisAngle(
        fwdAxis,
        THREE.MathUtils.degToRad(degRoll)
      );
      _qDelta.copy(qYaw).multiply(qPitch).multiply(qRoll);

      const worldDeltaMat = new THREE.Matrix4().makeRotationFromQuaternion(_qDelta);
      const localDelta = invBindRot.clone().multiply(worldDeltaMat).multiply(bindBoneWorldRot);
      worldMat.multiply(localDelta);
    }

    posedWorldMats.set(b.id, worldMat);

    const bindMat = bindMats.get(b.id);
    if (bindMat) {
      const skinMat = worldMat.clone().multiply(bindMat.clone().invert());
      skinMatrices.set(b.id, skinMat);
    } else {
      skinMatrices.set(b.id, new THREE.Matrix4());
    }
  }

  return { boneWorldMats: posedWorldMats, skinMatrices };
}

export function applyCpuSkinningToBuffers(
  basePositions: Float32Array,
  baseNormals: Float32Array,
  skinIndices: Uint16Array,
  skinWeights: Float32Array,
  skinMatrices: Map<number, THREE.Matrix4>,
  inflateOffset = 0,
  vertexOffsets?: Float32Array,
  isPosed = false
): { positions: Float32Array; normals: Float32Array } {
  const vertCount = Math.floor(basePositions.length / 3);
  const outPos = new Float32Array(basePositions.length);
  const outNorm = new Float32Array(baseNormals.length);

  const hasInflate = Math.abs(inflateOffset) > 1e-6;
  const hasVertOffsets = Boolean(vertexOffsets && vertexOffsets.length === basePositions.length);

  for (let i = 0; i < vertCount; i++) {
    const i3 = i * 3;
    let bx = basePositions[i3];
    let by = basePositions[i3 + 1];
    let bz = basePositions[i3 + 2];

    const bnx = baseNormals[i3];
    const bny = baseNormals[i3 + 1];
    const bnz = baseNormals[i3 + 2];

    if (hasInflate) {
      bx += bnx * inflateOffset;
      by += bny * inflateOffset;
      bz += bnz * inflateOffset;
    }

    if (hasVertOffsets && vertexOffsets) {
      bx += vertexOffsets[i3];
      by += vertexOffsets[i3 + 1];
      bz += vertexOffsets[i3 + 2];
    }

    if (!isPosed || skinMatrices.size === 0) {
      outPos[i3] = bx;
      outPos[i3 + 1] = by;
      outPos[i3 + 2] = bz;
      outNorm[i3] = bnx;
      outNorm[i3 + 1] = bny;
      outNorm[i3 + 2] = bnz;
      continue;
    }

    const i4 = i * 4;
    let sx = 0, sy = 0, sz = 0;
    let snx = 0, sny = 0, snz = 0;
    let wTotal = 0;

    for (let k = 0; k < 4; k++) {
      const w = skinWeights[i4 + k] ?? 0;
      if (w <= 0.0001) continue;
      const bId = skinIndices[i4 + k] ?? 0;
      const mat = skinMatrices.get(bId);
      if (!mat) continue;
      const e = mat.elements;
      sx += (e[0] * bx + e[4] * by + e[8] * bz + e[12]) * w;
      sy += (e[1] * bx + e[5] * by + e[9] * bz + e[13]) * w;
      sz += (e[2] * bx + e[6] * by + e[10] * bz + e[14]) * w;

      snx += (e[0] * bnx + e[4] * bny + e[8] * bnz) * w;
      sny += (e[1] * bnx + e[5] * bny + e[9] * bnz) * w;
      snz += (e[2] * bnx + e[6] * bny + e[10] * bnz) * w;
      wTotal += w;
    }

    if (wTotal > 0.001) {
      const inv = 1 / wTotal;
      outPos[i3] = sx * inv;
      outPos[i3 + 1] = sy * inv;
      outPos[i3 + 2] = sz * inv;
      const nLen = Math.hypot(snx, sny, snz) || 1;
      outNorm[i3] = snx / nLen;
      outNorm[i3 + 1] = sny / nLen;
      outNorm[i3 + 2] = snz / nLen;
    } else {
      outPos[i3] = bx;
      outPos[i3 + 1] = by;
      outPos[i3 + 2] = bz;
      outNorm[i3] = bnx;
      outNorm[i3 + 1] = bny;
      outNorm[i3 + 2] = bnz;
    }
  }

  return { positions: outPos, normals: outNorm };
}
