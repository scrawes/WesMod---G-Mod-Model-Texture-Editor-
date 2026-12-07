import * as THREE from 'three';
import {
  AddonExportConfig,
  AttachmentItem,
  BodygroupGroup,
  CustomMeshPayload,
  MaterialSlot,
  ParsedSourceMesh,
  ParsedSourceModel,
  SourceBone,
} from '../types/gmod';
import { createValveBipedSkeletonOnly, sourceVecToThree, threeVecToSource } from './mdlParser';
import { normalizePayloadPivot } from './meshImporter';

export function slugifySourceName(name: string): string {
  return (
    name
      .replace(/ğ/gi, 'g')
      .replace(/ü/gi, 'u')
      .replace(/ş/gi, 's')
      .replace(/ı/gi, 'i')
      .replace(/İ/g, 'i')
      .replace(/ö/gi, 'o')
      .replace(/ç/gi, 'c')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'part'
  );
}

export interface SMDSubMeshData {
  materialName: string;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
}

export function parseSMDFileDetailed(
  text: string,
  name: string
): {
  bones: SourceBone[];
  subMeshes: SMDSubMeshData[];
} {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const bones: SourceBone[] = [];

  type Bucket = {
    positions: number[];
    normals: number[];
    uvs: number[];
    skinIndices: number[];
    skinWeights: number[];
  };
  const buckets = new Map<string, Bucket>();
  const getBucket = (matName: string): Bucket => {
    const clean = matName.replace(/\.(bmp|tga|vtf|vmt|png|jpg)$/i, '') || 'body';
    let b = buckets.get(clean);
    if (!b) {
      b = { positions: [], normals: [], uvs: [], skinIndices: [], skinWeights: [] };
      buckets.set(clean, b);
    }
    return b;
  };

  let section: 'none' | 'nodes' | 'skeleton' | 'triangles' = 'none';
  let frame0 = false;
  let triLineIdx = 0;
  let currentMat = name || 'body';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.startsWith('//')) continue;
    if (line === 'nodes') {
      section = 'nodes';
      continue;
    }
    if (line === 'skeleton') {
      section = 'skeleton';
      continue;
    }
    if (line === 'triangles') {
      section = 'triangles';
      triLineIdx = 0;
      continue;
    }
    if (line === 'end') {
      section = 'none';
      continue;
    }

    if (section === 'nodes') {
      const m = line.match(/^(\d+)\s+"([^"]+)"\s+(-?\d+)/);
      if (m) {
        bones.push({
          id: parseInt(m[1], 10),
          name: m[2],
          parentId: parseInt(m[3], 10),
          position: [0, 0, 0],
          quaternion: [0, 0, 0, 1],
          euler: [0, 0, 0],
          sourcePos: [0, 0, 0],
        });
      }
    } else if (section === 'skeleton') {
      if (line.startsWith('time ')) {
        frame0 = line === 'time 0';
        continue;
      }
      if (frame0) {
        const parts = line.split(/\s+/).map(Number);
        if (parts.length >= 7) {
          const bone = bones.find((b) => b.id === parts[0]);
          if (bone) {
            bone.sourcePos = [parts[1], parts[2], parts[3]];
            bone.position = sourceVecToThree(parts[1], parts[2], parts[3]);
            // Source SMD angles (rx, ry, rz) apply Rz*Ry*Rx; mapped to Three (Y, Z, X) = Ry*Rx*Rz ('YXZ')
            const q = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(parts[5], parts[6], parts[4], 'YXZ')
            );
            bone.quaternion = [q.x, q.y, q.z, q.w];
            bone.euler = [parts[5], parts[6], parts[4]];
          }
        }
      }
    } else if (section === 'triangles') {
      if (triLineIdx === 0) {
        currentMat = line.split(/[/\\]/).pop() || line || 'body';
        triLineIdx = 1;
      } else {
        const parts = line.split(/\s+/).map(Number);
        if (parts.length >= 9) {
          const bucket = getBucket(currentMat);
          const [tx, ty, tz] = sourceVecToThree(parts[1], parts[2], parts[3]);
          bucket.positions.push(tx, ty, tz);
          bucket.normals.push(parts[5], parts[6], parts[4]);
          bucket.uvs.push(parts[7], parts[8]);

          const parentBone = Number.isFinite(parts[0]) ? parts[0] : 0;
          const linkCount = parts.length >= 10 && Number.isFinite(parts[9]) ? Math.min(4, Math.max(0, parts[9])) : 0;
          const bIds = [parentBone, 0, 0, 0];
          const bWts = [1, 0, 0, 0];
          if (linkCount > 0 && parts.length >= 10 + linkCount * 2) {
            let sum = 0;
            for (let k = 0; k < linkCount; k++) {
              bIds[k] = parts[10 + k * 2] ?? parentBone;
              bWts[k] = parts[11 + k * 2] ?? 0;
              sum += bWts[k];
            }
            if (sum > 0.0001) {
              for (let k = 0; k < 4; k++) bWts[k] /= sum;
            } else {
              bWts[0] = 1;
            }
          }
          bucket.skinIndices.push(bIds[0], bIds[1], bIds[2], bIds[3]);
          bucket.skinWeights.push(bWts[0], bWts[1], bWts[2], bWts[3]);
        }
        triLineIdx = triLineIdx >= 3 ? 0 : triLineIdx + 1;
      }
    }
  }

  const subMeshes: SMDSubMeshData[] = [];
  for (const [matName, bucket] of buckets.entries()) {
    const vertCount = Math.floor(bucket.positions.length / 3);
    if (vertCount < 3) continue;
    const indices = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) indices[i] = i;
    subMeshes.push({
      materialName: matName,
      positions: new Float32Array(bucket.positions),
      normals: new Float32Array(bucket.normals),
      uvs: new Float32Array(bucket.uvs),
      indices,
      skinIndices: new Uint16Array(bucket.skinIndices),
      skinWeights: new Float32Array(bucket.skinWeights),
    });
  }

  return { bones, subMeshes };
}

export function buildModelFromSMDFiles(
  smdFiles: { name: string; text: string }[],
  namespace = 'player/custom_pm'
): { model: ParsedSourceModel; textureNames: string[] } {
  const parsedList = smdFiles
    .map((f) => ({
      fileName: f.name.replace(/\.smd$/i, ''),
      ...parseSMDFileDetailed(f.text, f.name.replace(/\.smd$/i, '')),
    }))
    .filter((p) => p.subMeshes.length > 0 || p.bones.length > 0);

  const bestRig = parsedList
    .slice()
    .sort((a, b) => b.bones.length - a.bones.length)[0];
  const bones = bestRig?.bones ?? [];

  const textureNames: string[] = [];
  const matIndexOf = (matName: string): number => {
    const existing = textureNames.findIndex((t) => t.toLowerCase() === matName.toLowerCase());
    if (existing >= 0) return existing;
    textureNames.push(matName);
    return textureNames.length - 1;
  };

  const meshes: ParsedSourceMesh[] = [];
  const multiSmd = parsedList.filter((p) => p.subMeshes.length > 0);

  multiSmd.forEach((entry, fIdx) => {
    entry.subMeshes.forEach((sm, sIdx) => {
      const mIdx = matIndexOf(sm.materialName);
      const id = `smd_${fIdx}_${sIdx}_${slugifySourceName(sm.materialName)}`;
      meshes.push({
        id,
        name: id,
        bodypartName:
          multiSmd.length > 1
            ? `${entry.fileName}:${sm.materialName}`
            : sm.materialName,
        materialIndex: mIdx,
        positions: sm.positions,
        normals: sm.normals,
        uvs: sm.uvs,
        indices: sm.indices,
        skinIndices: sm.skinIndices,
        skinWeights: sm.skinWeights,
        visible: true,
      });
    });
  });

  if (textureNames.length === 0) textureNames.push('body');
  const mainName = multiSmd[0]?.fileName || parsedList[0]?.fileName || 'smd_model';

  return {
    textureNames,
    model: {
      sourceType: 'source_smd',
      isStandaloneViewer: true,
      modelName: mainName,
      internalPath: `models/${namespace}/${slugifySourceName(mainName)}.mdl`,
      bones,
      cdMaterials: [`models/${namespace}/`],
      textureNames,
      bodygroups: [],
      skinFamilies: [{ index: 0, name: 'Skin 0 (Varsayılan)', textureIndices: textureNames.map((_, i) => i) }],
      activeSkinIndex: 0,
      meshes,
      warnings:
        bones.length === 0
          ? ['Bu SMD dosyasında iskelet kemiği yok; GMod’a aktarmadan önce sol panelden ValveBiped iskeleti ekleyebilirsin.']
          : [],
      rawFiles: {},
    },
  };
}

export function parseSMDText(text: string, name: string): {
  bones: SourceBone[];
  mesh: CustomMeshPayload;
  materialNames: string[];
} {
  const detailed = parseSMDFileDetailed(text, name);
  let totalVerts = 0;
  for (const sm of detailed.subMeshes) {
    totalVerts += Math.floor(sm.positions.length / 3);
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let pOff = 0;
  let uvOff = 0;
  for (const sm of detailed.subMeshes) {
    positions.set(sm.positions, pOff);
    normals.set(sm.normals, pOff);
    uvs.set(sm.uvs, uvOff);
    pOff += sm.positions.length;
    uvOff += sm.uvs.length;
  }

  return {
    bones: detailed.bones,
    mesh: normalizePayloadPivot(positions, normals, uvs, name, 'smd'),
    materialNames: detailed.subMeshes.map((sm) => sm.materialName),
  };
}

export interface ParsedQCInfo {
  modelName?: string;
  scale?: number;
  cdMaterials: string[];
  surfaceProp?: string;
  animPreset?: 'male' | 'female';
  referenceSmds: string[];
  bodygroups: {
    name: string;
    options: { name: string; isBlank: boolean; smdFile?: string }[];
  }[];
}

export function parseQCFile(qcText: string): ParsedQCInfo {
  const info: ParsedQCInfo = {
    cdMaterials: [],
    referenceSmds: [],
    bodygroups: [],
  };

  const modelNameMatch = qcText.match(/\$modelname\s+["']([^"']+)["']/i);
  if (modelNameMatch) info.modelName = modelNameMatch[1].replace(/\\/g, '/');

  const scaleMatch = qcText.match(/\$scale\s+([0-9.]+)/i);
  if (scaleMatch) info.scale = parseFloat(scaleMatch[1]);

  const surfMatch = qcText.match(/\$surfaceprop\s+["']([^"']+)["']/i);
  if (surfMatch) info.surfaceProp = surfMatch[1];

  if (/f_anm\.mdl|female_shared/i.test(qcText)) info.animPreset = 'female';
  else if (/m_anm\.mdl|male_shared/i.test(qcText)) info.animPreset = 'male';

  const cdRegex = /\$cdmaterials\s+["']([^"']+)["']/gi;
  let cdm: RegExpExecArray | null;
  while ((cdm = cdRegex.exec(qcText)) !== null) {
    info.cdMaterials.push(cdm[1].replace(/\\/g, '/'));
  }

  const modelRegex = /\$model\s+["'][^"']+["']\s+["']([^"']+)["']/gi;
  let mm: RegExpExecArray | null;
  while ((mm = modelRegex.exec(qcText)) !== null) {
    info.referenceSmds.push(mm[1].replace(/\\/g, '/').split('/').pop()!.toLowerCase());
  }

  const bgRegex = /\$bodygroup\s+["']([^"']+)["']\s*\{([\s\S]*?)\}/gi;
  let bgm: RegExpExecArray | null;
  while ((bgm = bgRegex.exec(qcText)) !== null) {
    const bgName = bgm[1];
    const body = bgm[2];
    const options: { name: string; isBlank: boolean; smdFile?: string }[] = [];
    const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/^blank\b/i.test(line)) {
        options.push({ name: 'Yok (Blank)', isBlank: true });
      } else {
        const stMatch = line.match(/^studio\s+["']([^"']+)["']/i);
        if (stMatch) {
          const smdBase = stMatch[1].replace(/\\/g, '/').split('/').pop()!;
          const optName = smdBase
            .replace(/\.smd$/i, '')
            .replace(new RegExp(`^${slugifySourceName(bgName)}_`, 'i'), '');
          options.push({
            name: optName || smdBase,
            isBlank: false,
            smdFile: smdBase.toLowerCase(),
          });
        }
      }
    }
    if (options.length > 0) {
      info.bodygroups.push({ name: bgName, options });
    }
  }

  return info;
}

export function buildModelFromQCAndSMDs(
  qcText: string,
  smdFiles: { name: string; text: string }[],
  fallbackNamespace = 'player/custom_pm'
): { model: ParsedSourceModel; textureNames: string[]; qcInfo: ParsedQCInfo } {
  const qcInfo = parseQCFile(qcText);
  const ns =
    qcInfo.cdMaterials[0]?.replace(/^models\//i, '').replace(/\/+$/, '') || fallbackNamespace;

  const parsedMap = new Map<
    string,
    { fileName: string; bones: SourceBone[]; subMeshes: SMDSubMeshData[] }
  >();
  for (const f of smdFiles) {
    const base = f.name.split('/').pop() || f.name;
    parsedMap.set(base.toLowerCase(), {
      fileName: base.replace(/\.smd$/i, ''),
      ...parseSMDFileDetailed(f.text, base.replace(/\.smd$/i, '')),
    });
  }

  let bestBones: SourceBone[] = [];
  for (const entry of parsedMap.values()) {
    if (entry.bones.length > bestBones.length) bestBones = entry.bones;
  }

  const textureNames: string[] = [];
  const matIndexOf = (matName: string): number => {
    const existing = textureNames.findIndex((t) => t.toLowerCase() === matName.toLowerCase());
    if (existing >= 0) return existing;
    textureNames.push(matName);
    return textureNames.length - 1;
  };

  const meshes: ParsedSourceMesh[] = [];
  const consumedSmds = new Set<string>();
  const bodygroups: BodygroupGroup[] = [];

  const pushSmdEntry = (smdKey: string, labelPrefix: string): string[] => {
    const entry = parsedMap.get(smdKey);
    if (!entry) return [];
    consumedSmds.add(smdKey);
    const keys: string[] = [];
    entry.subMeshes.forEach((sm, sIdx) => {
      const mIdx = matIndexOf(sm.materialName);
      const id = `qc_${slugifySourceName(entry.fileName)}_${sIdx}_${slugifySourceName(sm.materialName)}`;
      keys.push(id);
      meshes.push({
        id,
        name: id,
        bodypartName: labelPrefix ? `${labelPrefix}:${sm.materialName}` : sm.materialName,
        materialIndex: mIdx,
        positions: sm.positions,
        normals: sm.normals,
        uvs: sm.uvs,
        indices: sm.indices,
        skinIndices: sm.skinIndices,
        skinWeights: sm.skinWeights,
        visible: true,
      });
    });
    return keys;
  };

  for (const refSmd of qcInfo.referenceSmds) {
    pushSmdEntry(refSmd, '');
  }

  qcInfo.bodygroups.forEach((bg, bgIdx) => {
    const opts = bg.options.map((opt, optIdx) => {
      if (opt.isBlank || !opt.smdFile) {
        return {
          index: optIdx,
          name: opt.name,
          isBlank: true,
          meshKeys: [] as string[],
          triangleCount: 0,
          vertexCount: 0,
        };
      }
      const meshKeys = pushSmdEntry(opt.smdFile, `${bg.name}:${opt.name}`);
      const tris = meshKeys.reduce((sum, mk) => {
        const m = meshes.find((mm) => mm.id === mk);
        return sum + (m ? Math.floor(m.indices.length / 3) : 0);
      }, 0);
      const verts = meshKeys.reduce((sum, mk) => {
        const m = meshes.find((mm) => mm.id === mk);
        return sum + (m ? Math.floor(m.positions.length / 3) : 0);
      }, 0);
      return {
        index: optIdx,
        name: opt.name,
        isBlank: false,
        meshKeys,
        triangleCount: tris,
        vertexCount: verts,
      };
    });

    const firstNonBlank = opts.findIndex((o) => !o.isBlank && o.meshKeys.length > 0);
    bodygroups.push({
      id: `qc_bg_${bgIdx}_${slugifySourceName(bg.name)}`,
      index: bgIdx,
      name: bg.name,
      activeIndex: firstNonBlank >= 0 ? firstNonBlank : 0,
      options: opts,
    });
  });

  // Any remaining SMD not referenced directly by $model/$bodygroup
  for (const [smdKey] of parsedMap.entries()) {
    if (!consumedSmds.has(smdKey) && !/^(ragdoll|idle|anims?|phymodel)\b/i.test(smdKey)) {
      pushSmdEntry(smdKey, '');
    }
  }

  if (textureNames.length === 0) textureNames.push('body');
  const rawModelStem =
    qcInfo.modelName?.split('/').pop()?.replace(/\.mdl$/i, '') ||
    Array.from(parsedMap.values())[0]?.fileName ||
    'qc_model';

  return {
    textureNames,
    qcInfo,
    model: {
      sourceType: 'source_smd',
      isStandaloneViewer: false,
      modelName: rawModelStem,
      internalPath: qcInfo.modelName ? `models/${qcInfo.modelName.replace(/^models\//i, '')}` : `models/${ns}/${rawModelStem}.mdl`,
      bones: bestBones,
      cdMaterials: qcInfo.cdMaterials.length > 0 ? qcInfo.cdMaterials : [`models/${ns}/`],
      textureNames,
      bodygroups,
      skinFamilies: [
        { index: 0, name: 'Skin 0 (Varsayılan)', textureIndices: textureNames.map((_, i) => i) },
      ],
      activeSkinIndex: 0,
      meshes,
      warnings:
        bestBones.length === 0
          ? ['QC/SMD içinde iskelet bulunamadı; sol panelden ValveBiped ekleyebilirsiniz.']
          : [],
      rawFiles: {},
    },
  };
}

function boneToSourceEuler(b: SourceBone): [number, number, number] {
  const q = new THREE.Quaternion(b.quaternion[0], b.quaternion[1], b.quaternion[2], b.quaternion[3]);
  if (q.lengthSq() > 0.0001) {
    q.normalize();
    const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    return [e.z, e.x, e.y];
  }
  const [ex, ey, ez] = b.euler ?? [0, 0, 0];
  return [ez, ex, ey];
}

export function generateMeshSubsetSMD(
  model: ParsedSourceModel,
  meshes: ParsedSourceMesh[],
  materialName = 'body'
): string {
  const out: string[] = ['version 1', 'nodes'];
  const bones = model.bones.length > 0 ? model.bones : createValveBipedSkeletonOnly();
  for (const b of bones) {
    out.push(`  ${b.id} "${b.name}" ${b.parentId}`);
  }

  out.push('end', 'skeleton', 'time 0');
  for (const b of bones) {
    const [sx, sy, sz] = b.sourcePos ?? threeVecToSource(b.position[0], b.position[1], b.position[2]);
    const [rx, ry, rz] = boneToSourceEuler(b);
    out.push(
      `  ${b.id} ${sx.toFixed(6)} ${sy.toFixed(6)} ${sz.toFixed(6)} ${rx.toFixed(6)} ${ry.toFixed(6)} ${rz.toFixed(6)}`
    );
  }
  out.push('end', 'triangles');

  const matFallback = model.textureNames[0] || materialName;
  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();

  for (const mesh of meshes) {
    if (mesh.visible === false) continue;
    const mat = model.textureNames[mesh.materialIndex] || matFallback;
    const idx = mesh.indices;
    const hiddenSet =
      mesh.hiddenTriangles && mesh.hiddenTriangles.length > 0
        ? new Set(mesh.hiddenTriangles)
        : null;
    const inflate = mesh.inflateOffset ?? 0;
    const vOffsets = mesh.vertexOffsets;

    const hasTransform =
      mesh.transform &&
      (mesh.transform.position.some((v) => v !== 0) ||
        mesh.transform.rotation.some((v) => v !== 0) ||
        mesh.transform.scale.some((v) => v !== 1));

    let trMat: THREE.Matrix4 | null = null;
    if (hasTransform) {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let p = 0; p < mesh.positions.length; p += 3) {
        const px = mesh.positions[p];
        const py = mesh.positions[p + 1];
        const pz = mesh.positions[p + 2];
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;
      }
      const cx = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
      const cy = Number.isFinite(minY) ? (minY + maxY) * 0.5 : 0;
      const cz = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;

      const toOrigin = new THREE.Matrix4().makeTranslation(-cx, -cy, -cz);
      const rsMat = new THREE.Matrix4().compose(
        new THREE.Vector3(
          cx + mesh.transform!.position[0],
          cy + mesh.transform!.position[1],
          cz + mesh.transform!.position[2]
        ),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            THREE.MathUtils.degToRad(mesh.transform!.rotation[0]),
            THREE.MathUtils.degToRad(mesh.transform!.rotation[1]),
            THREE.MathUtils.degToRad(mesh.transform!.rotation[2])
          )
        ),
        new THREE.Vector3(...mesh.transform!.scale)
      );
      trMat = rsMat.multiply(toOrigin);
    }
    const trNormalMat = trMat ? new THREE.Matrix3().getNormalMatrix(trMat) : null;

    for (let i = 0; i + 2 < idx.length; i += 3) {
      const triIdx = i / 3;
      if (hiddenSet && hiddenSet.has(triIdx)) continue;
      out.push(mat);
      const triVerts = [idx[i], idx[i + 1], idx[i + 2]];
      for (const vi of triVerts) {
        tmpNorm.set(
          mesh.normals[vi * 3] ?? 0,
          mesh.normals[vi * 3 + 1] ?? 1,
          mesh.normals[vi * 3 + 2] ?? 0
        );
        if (tmpNorm.lengthSq() > 0.00001) {
          tmpNorm.normalize();
        } else {
          tmpNorm.set(0, 1, 0);
        }

        const ox = vOffsets ? (vOffsets[vi * 3] ?? 0) : 0;
        const oy = vOffsets ? (vOffsets[vi * 3 + 1] ?? 0) : 0;
        const oz = vOffsets ? (vOffsets[vi * 3 + 2] ?? 0) : 0;

        tmpPos.set(
          (mesh.positions[vi * 3] ?? 0) + tmpNorm.x * inflate + ox,
          (mesh.positions[vi * 3 + 1] ?? 0) + tmpNorm.y * inflate + oy,
          (mesh.positions[vi * 3 + 2] ?? 0) + tmpNorm.z * inflate + oz
        );

        if (trMat && trNormalMat) {
          tmpPos.applyMatrix4(trMat);
          tmpNorm.applyMatrix3(trNormalMat).normalize();
        }
        const [sx, sy, sz] = threeVecToSource(tmpPos.x, tmpPos.y, tmpPos.z);
        const nx = tmpNorm.z;
        const ny = tmpNorm.x;
        const nz = tmpNorm.y;
        const u = mesh.uvs[vi * 2] ?? 0;
        const v = mesh.uvs[vi * 2 + 1] ?? 0;

        const links: { bone: number; weight: number }[] = [];
        for (let k = 0; k < 4; k++) {
          const bi = mesh.skinIndices[vi * 4 + k] ?? 0;
          const bw = mesh.skinWeights[vi * 4 + k] ?? 0;
          if (bw > 0.0005 && bi < bones.length) {
            links.push({ bone: bi, weight: bw });
          }
        }
        if (links.length === 0) {
          links.push({ bone: 0, weight: 1 });
        } else {
          const sum = links.reduce((acc, l) => acc + l.weight, 0);
          if (sum > 0.0001) {
            links.forEach((l) => {
              l.weight /= sum;
            });
          }
        }
        const primaryBone = links[0].bone;
        const linkStr = links.map((l) => `${l.bone} ${l.weight.toFixed(6)}`).join(' ');
        out.push(
          `  ${primaryBone} ${sx.toFixed(6)} ${sy.toFixed(6)} ${sz.toFixed(6)} ${nx.toFixed(6)} ${ny.toFixed(6)} ${nz.toFixed(6)} ${u.toFixed(6)} ${v.toFixed(6)} ${links.length} ${linkStr}`
        );
      }
    }
  }

  out.push('end');
  return out.join('\n');
}

export function generateReferenceSMD(
  model: ParsedSourceModel,
  materialName = 'body'
): string {
  const groupedKeys = new Set<string>();
  model.bodygroups.forEach((bg) => {
    bg.options.forEach((opt) => opt.meshKeys.forEach((k) => groupedKeys.add(k)));
  });

  const coreMeshes =
    groupedKeys.size > 0
      ? model.meshes.filter((m) => {
          const baseKey = m.name.replace(/_me_\d+$/, '');
          return !groupedKeys.has(m.name) && !groupedKeys.has(baseKey);
        })
      : model.meshes;

  return generateMeshSubsetSMD(model, coreMeshes, materialName);
}

export function generateAttachmentSMD(
  item: AttachmentItem,
  bones: SourceBone[],
  geometry: THREE.BufferGeometry,
  materialName: string
): string {
  const safeBones = bones.length > 0 ? bones : createValveBipedSkeletonOnly();
  const out: string[] = ['version 1', 'nodes'];
  for (const b of safeBones) {
    out.push(`  ${b.id} "${b.name}" ${b.parentId}`);
  }

  out.push('end', 'skeleton', 'time 0');
  for (const b of safeBones) {
    const [sx, sy, sz] = b.sourcePos ?? threeVecToSource(b.position[0], b.position[1], b.position[2]);
    const [rx, ry, rz] = boneToSourceEuler(b);
    out.push(
      `  ${b.id} ${sx.toFixed(6)} ${sy.toFixed(6)} ${sz.toFixed(6)} ${rx.toFixed(6)} ${ry.toFixed(6)} ${rz.toFixed(6)}`
    );
  }
  out.push('end', 'triangles');

  const worldMats = computeBoneWorldMatrices(safeBones);
  const targetBone = safeBones.find((b) => b.name === item.targetBoneName) ?? safeBones[0];
  const boneId = targetBone?.id ?? 0;
  const boneWorldMat = worldMats.get(boneId) ?? new THREE.Matrix4();

  const localMat = new THREE.Matrix4().compose(
    new THREE.Vector3(...item.position),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        THREE.MathUtils.degToRad(item.rotation[0]),
        THREE.MathUtils.degToRad(item.rotation[1]),
        THREE.MathUtils.degToRad(item.rotation[2])
      )
    ),
    new THREE.Vector3(...item.scale)
  );
  const finalMat = boneWorldMat.clone().multiply(localMat);
  const normalMat = new THREE.Matrix3().getNormalMatrix(finalMat);

  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const uvAttr = geometry.getAttribute('uv');
  const indexAttr = geometry.getIndex();

  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  const emitVertex = (vi: number) => {
    vPos.fromBufferAttribute(posAttr, vi).applyMatrix4(finalMat);
    if (normAttr) {
      vNorm.fromBufferAttribute(normAttr, vi).applyMatrix3(normalMat).normalize();
    } else {
      vNorm.set(0, 1, 0);
    }
    const u = uvAttr ? uvAttr.getX(vi) : 0;
    const v = uvAttr ? uvAttr.getY(vi) : 0;
    const [sx, sy, sz] = threeVecToSource(vPos.x, vPos.y, vPos.z);
    const nx = vNorm.z;
    const ny = vNorm.x;
    const nz = vNorm.y;
    out.push(
      `  ${boneId} ${sx.toFixed(6)} ${sy.toFixed(6)} ${sz.toFixed(6)} ${nx.toFixed(6)} ${ny.toFixed(6)} ${nz.toFixed(6)} ${u.toFixed(6)} ${v.toFixed(6)} 1 ${boneId} 1.000000`
    );
  };

  if (indexAttr) {
    for (let i = 0; i + 2 < indexAttr.count; i += 3) {
      out.push(materialName);
      emitVertex(indexAttr.getX(i));
      emitVertex(indexAttr.getX(i + 1));
      emitVertex(indexAttr.getX(i + 2));
    }
  } else {
    for (let i = 0; i + 2 < posAttr.count; i += 3) {
      out.push(materialName);
      emitVertex(i);
      emitVertex(i + 1);
      emitVertex(i + 2);
    }
  }

  out.push('end');
  return out.join('\n');
}

export function computeBoneWorldMatrices(bones: SourceBone[]): Map<number, THREE.Matrix4> {
  const map = new Map<number, THREE.Matrix4>();
  const sorted = [...bones].sort((a, b) => a.id - b.id);
  for (const b of sorted) {
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(...b.position),
      new THREE.Quaternion(...b.quaternion),
      new THREE.Vector3(1, 1, 1)
    );
    if (b.parentId >= 0 && map.has(b.parentId)) {
      map.set(b.id, map.get(b.parentId)!.clone().multiply(local));
    } else {
      map.set(b.id, local);
    }
  }
  return map;
}

export type QcFixAction =
  | 'attach_valvebiped'
  | 'open_bone_mapper'
  | 'auto_match_materials'
  | 'disable_stale_mdl'
  | 'hide_covered_body';

export interface QcValidationIssue {
  level: 'error' | 'warning';
  message: string;
  fixAction?: QcFixAction;
  fixLabel?: string;
}

const isPow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;

export function validateModelForQC(
  model: ParsedSourceModel | null,
  config: AddonExportConfig,
  materials: MaterialSlot[] = [],
  attachments: AttachmentItem[] = []
): QcValidationIssue[] {
  const issues: QcValidationIssue[] = [];
  if (!model) {
    issues.push({ level: 'error', message: 'Henüz sahnede aktif bir model yok.' });
    return issues;
  }

  const boneNames = new Set(model.bones.map((b) => b.name));
  const hasPelvis = boneNames.has('ValveBiped.Bip01_Pelvis');
  const hasHead = boneNames.has('ValveBiped.Bip01_Head1');
  if (model.bones.length === 0) {
    issues.push({
      level: model.isStandaloneViewer ? 'warning' : 'error',
      message: model.isStandaloneViewer
        ? 'Tekli ürün/obje iskeletsiz (GMod PM derlemesi için iskelet gerekir, tekli GLB/OBJ/SMD indirilebilir).'
        : 'Modelde hiç kemik yok. GMod PM için ValveBiped iskeleti gerekli.',
      fixAction: 'attach_valvebiped',
      fixLabel: 'ValveBiped İskeleti Ekle',
    });
  } else if (!hasPelvis || !hasHead) {
    issues.push({
      level: 'warning',
      message: 'Standart ValveBiped kemikleri (Pelvis/Head1) eksik; GMod animasyonları için Kemik Eşleştirme Sihirbazını çalıştır.',
      fixAction: 'open_bone_mapper',
      fixLabel: 'Kemik Sihirbazını Aç',
    });
  }

  const visibleMeshes = model.meshes.filter((m) => m.visible !== false);
  const visibleAtts = attachments.filter((a) => a.visible);
  if (visibleMeshes.length === 0 && visibleAtts.length === 0) {
    issues.push({ level: 'error', message: 'Görünür hiç mesh parçası yok.' });
  }

  let totalTris = 0;
  let unweightedVerts = 0;
  visibleMeshes.forEach((m) => {
    const hiddenCount = m.hiddenTriangles?.length ?? 0;
    totalTris += Math.max(0, Math.floor(m.indices.length / 3) - hiddenCount);
    const vCnt = Math.floor(m.positions.length / 3);
    if (model.bones.length > 0 && m.skinWeights.length >= vCnt * 4) {
      for (let i = 0; i < vCnt; i += 8) {
        const s =
          (m.skinWeights[i * 4] ?? 0) +
          (m.skinWeights[i * 4 + 1] ?? 0) +
          (m.skinWeights[i * 4 + 2] ?? 0) +
          (m.skinWeights[i * 4 + 3] ?? 0);
        if (s < 0.01) unweightedVerts += 8;
      }
    }
  });

  if (totalTris > 65000) {
    issues.push({
      level: 'warning',
      message: `Toplam görünür üçgen sayısı yüksek (${totalTris.toLocaleString()}). Source studiomdl sınırını aşmamak için kıyafet altındaki deriyi gizleyebilirsiniz.`,
      fixAction: 'hide_covered_body',
      fixLabel: 'Alt Deriyi Gizle',
    });
  }

  if (unweightedVerts > 0) {
    issues.push({
      level: 'warning',
      message: `Bazı köşelerde kemik ağırlığı (skin weight) boş (~${unweightedVerts} örnek). Kıyafet aktarımında ağırlık kopyalamayı deneyin.`,
    });
  }

  if (materials.length > 0) {
    const missingTex = materials.filter(
      (m) => !m.previewDataUrl && !m.paintLayerDataUrl && (!m.decals || m.decals.length === 0)
    );
    if (missingTex.length > 0) {
      issues.push({
        level: 'warning',
        message: `${missingTex.length} materyal yuvasında henüz doku yok (${missingTex.slice(0, 2).map((x) => x.name).join(', ')}).`,
        fixAction: 'auto_match_materials',
        fixLabel: 'Otomatik Eşleştir',
      });
    }

    const nonPow2 = materials.filter(
      (m) =>
        (m.sourceWidth && !isPow2(m.sourceWidth)) ||
        (m.sourceHeight && !isPow2(m.sourceHeight))
    );
    if (nonPow2.length > 0) {
      issues.push({
        level: 'warning',
        message: `2'nin kuvveti olmayan doku boyutu tespit edildi (${nonPow2[0].name}: ${nonPow2[0].sourceWidth}x${nonPow2[0].sourceHeight}). VTF dışa aktarımında otomatik 2'nin kuvvetine ölçeklenecek.`,
      });
    }
  }

  if (config.qcIncludeOriginalMdlBinaries) {
    const hasEdits =
      visibleAtts.length > 0 ||
      model.meshes.some(
        (m) =>
          (m.hiddenTriangles && m.hiddenTriangles.length > 0) ||
          (m.inflateOffset && Math.abs(m.inflateOffset) > 0.0001) ||
          Boolean(m.vertexOffsets) ||
          Boolean(m.transform) ||
          m.id.startsWith('outfit_')
      );
    if (hasEdits) {
      issues.push({
        level: 'warning',
        message:
          'Mesh düzenlemeleri veya yeni kıyafetler var; eski .mdl ikili dosyaları yerine source_compile/.qc derlenmeli.',
        fixAction: 'disable_stale_mdl',
        fixLabel: 'Eski MDL’i Kapat',
      });
    }
  }

  return issues;
}

export function generateQC(
  config: AddonExportConfig,
  attachments: AttachmentItem[],
  model?: ParsedSourceModel
): string {
  const safeModelId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = config.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
  const visibleAttachments = attachments.filter((a) => a.visible);
  const surfaceProp = config.qcSurfaceProp?.trim() || 'flesh';
  const animPreset = config.qcAnimPreset || 'male';

  const lines: string[] = [`$modelname "${ns}/${safeModelId}.mdl"`];

  if (config.hogwartsModelScale && Math.abs(config.hogwartsModelScale - 1) > 0.01) {
    lines.push(`$scale ${config.hogwartsModelScale.toFixed(2)}`);
  }

  lines.push(``, `$model "body" "${safeModelId}_reference.smd"`, ``);

  const mergedItems = visibleAttachments.filter((a) => a.qcMode === 'merge_smd');
  for (const item of mergedItems) {
    const slug = slugifySourceName(item.name);
    lines.push(`$model "gear_${slug}" "gear_${slug}.smd"`);
  }

  const groupedExtra = new Map<string, string[]>();
  visibleAttachments
    .filter((a) => a.qcMode === 'bodygroup')
    .forEach((item) => {
      const groupName = slugifySourceName(item.targetBodygroupName || item.name);
      const slug = slugifySourceName(item.name);
      const arr = groupedExtra.get(groupName) ?? [];
      arr.push(`gear_${slug}.smd`);
      groupedExtra.set(groupName, arr);
    });

  if (model && model.bodygroups.length > 0) {
    lines.push(``);
    for (const bg of model.bodygroups) {
      const bgSlug = slugifySourceName(bg.name);
      lines.push(`$bodygroup "${bgSlug}"`);
      lines.push(`{`);
      for (const opt of bg.options) {
        if (opt.isBlank) {
          lines.push(`    blank`);
        } else {
          const optSlug = slugifySourceName(opt.name);
          lines.push(`    studio "${bgSlug}_${optSlug}.smd"`);
        }
      }
      const extras = groupedExtra.get(bgSlug) ?? [];
      for (const extraSmd of extras) {
        lines.push(`    studio "${extraSmd}"`);
      }
      groupedExtra.delete(bgSlug);
      lines.push(`}`);
    }
  }

  for (const [groupName, smds] of groupedExtra.entries()) {
    lines.push(``);
    lines.push(`$bodygroup "${groupName}"`);
    lines.push(`{`);
    for (const s of smds) {
      lines.push(`    studio "${s}"`);
    }
    lines.push(`    blank`);
    lines.push(`}`);
  }

  if (model && model.skinFamilies.length > 1) {
    const baseTex = model.textureNames[0] || 'body';
    lines.push(``);
    lines.push(`$texturegroup "skinfamilies"`);
    lines.push(`{`);
    model.skinFamilies.forEach((sf, idx) => {
      if (idx === 0) {
        lines.push(`    { "${baseTex}" }`);
      } else {
        const suffix = slugifySourceName(sf.name.split(' ')[0]);
        lines.push(`    { "${baseTex}_${suffix}" }`);
      }
    });
    lines.push(`}`);
  }

  lines.push(
    ``,
    `$surfaceprop "${surfaceProp}"`,
    `$contents "solid"`,
    `$mostlyopaque`,
    ``,
    `$cdmaterials "models/${ns}/"`
  );

  if (config.qcIncludeEyeAttachments) {
    lines.push(
      ``,
      `$attachment "eyes" "ValveBiped.Bip01_Head1" 3.20 -3.50 0.00 absolute`
    );
  }
  if (config.qcIncludeHandAttachments) {
    lines.push(
      `$attachment "anim_attachment_RH" "ValveBiped.Bip01_R_Hand" 0.00 -3.20 0.00 rotate 0 0 0`,
      `$attachment "anim_attachment_LH" "ValveBiped.Bip01_L_Hand" 0.00 -3.20 0.00 rotate 0 0 0`
    );
  }

  if (animPreset === 'female') {
    lines.push(
      ``,
      `$includemodel "f_anm.mdl"`,
      `$includemodel "humans/female_shared.mdl"`,
      `$includemodel "humans/female_ss.mdl"`,
      `$includemodel "humans/female_gestures.mdl"`,
      `$includemodel "humans/female_postures.mdl"`
    );
  } else {
    lines.push(
      ``,
      `$includemodel "m_anm.mdl"`,
      `$includemodel "humans/male_shared.mdl"`,
      `$includemodel "humans/male_ss.mdl"`,
      `$includemodel "humans/male_gestures.mdl"`,
      `$includemodel "humans/male_postures.mdl"`
    );
  }

  if (config.qcCustomLines?.trim()) {
    lines.push(``, config.qcCustomLines.trim());
  }

  const rootBone =
    model?.bones.find((b) => /pelvis/i.test(b.name))?.name ||
    model?.bones[0]?.name ||
    'ValveBiped.Bip01_Pelvis';

  lines.push(
    ``,
    `$sequence "ragdoll" {`,
    `    "${safeModelId}_reference.smd"`,
    `    activity "ACT_DIERAGDOLL" 1`,
    `}`,
    ``,
    `$collisionjoints "${safeModelId}_reference.smd"`,
    `{`,
    `    $mass 90.0`,
    `    $inertia 10.0`,
    `    $damping 0.01`,
    `    $rotdamping 1.5`,
    `    $rootbone "${rootBone}"`,
    `}`
  );

  return lines.join('\n');
}
