import * as THREE from 'three';
import JSZip from 'jszip';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import {
  AttachmentItem,
  MaterialSlot,
  ParsedSourceMesh,
  ParsedSourceModel,
  SourceBone,
} from '../types/gmod';
import { buildGeometryFromCustomMesh } from './meshImporter';
import { computeMeshBounds } from './autoAlign';
import {
  computeBoneWorldMatrices,
  generateAttachmentSMD,
  generateMeshSubsetSMD,
  slugifySourceName,
} from './smdCodec';
import { compositeMaterialToCanvas, encodeMaterialToVTF, generateVMT } from './vtfCodec';

function buildBakedGeometryFromSourceMesh(mesh: ParsedSourceMesh): THREE.BufferGeometry {
  const hiddenSet =
    mesh.hiddenTriangles && mesh.hiddenTriangles.length > 0
      ? new Set(mesh.hiddenTriangles)
      : null;
  const inflate = mesh.inflateOffset ?? 0;
  const vOffsets = mesh.vertexOffsets;

  const vertCount = Math.floor(mesh.positions.length / 3);
  const posArr = new Float32Array(mesh.positions.length);
  const normArr = new Float32Array(mesh.normals.length);

  const bounds = computeMeshBounds(mesh.positions);
  const [cx, cy, cz] = bounds.center;
  const tr = mesh.transform;
  const hasTransform =
    tr &&
    (tr.position.some((v) => v !== 0) ||
      tr.rotation.some((v) => v !== 0) ||
      tr.scale.some((v) => v !== 1));

  let trMat: THREE.Matrix4 | null = null;
  let trNormalMat: THREE.Matrix3 | null = null;
  if (hasTransform && tr) {
    const toOrigin = new THREE.Matrix4().makeTranslation(-cx, -cy, -cz);
    const rsMat = new THREE.Matrix4().compose(
      new THREE.Vector3(cx + tr.position[0], cy + tr.position[1], cz + tr.position[2]),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          THREE.MathUtils.degToRad(tr.rotation[0]),
          THREE.MathUtils.degToRad(tr.rotation[1]),
          THREE.MathUtils.degToRad(tr.rotation[2])
        )
      ),
      new THREE.Vector3(...tr.scale)
    );
    trMat = rsMat.multiply(toOrigin);
    trNormalMat = new THREE.Matrix3().getNormalMatrix(trMat);
  }

  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  for (let i = 0; i < vertCount; i++) {
    vNorm.set(
      mesh.normals[i * 3] ?? 0,
      mesh.normals[i * 3 + 1] ?? 1,
      mesh.normals[i * 3 + 2] ?? 0
    );
    if (vNorm.lengthSq() > 0.00001) vNorm.normalize();
    else vNorm.set(0, 1, 0);

    const ox = vOffsets ? (vOffsets[i * 3] ?? 0) : 0;
    const oy = vOffsets ? (vOffsets[i * 3 + 1] ?? 0) : 0;
    const oz = vOffsets ? (vOffsets[i * 3 + 2] ?? 0) : 0;

    vPos.set(
      (mesh.positions[i * 3] ?? 0) + vNorm.x * inflate + ox,
      (mesh.positions[i * 3 + 1] ?? 0) + vNorm.y * inflate + oy,
      (mesh.positions[i * 3 + 2] ?? 0) + vNorm.z * inflate + oz
    );

    if (trMat && trNormalMat) {
      vPos.applyMatrix4(trMat);
      vNorm.applyMatrix3(trNormalMat).normalize();
    }

    posArr[i * 3] = vPos.x;
    posArr[i * 3 + 1] = vPos.y;
    posArr[i * 3 + 2] = vPos.z;
    normArr[i * 3] = vNorm.x;
    normArr[i * 3 + 1] = vNorm.y;
    normArr[i * 3 + 2] = vNorm.z;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(mesh.uvs), 2));

  if (hiddenSet) {
    const filtered: number[] = [];
    const totalTris = Math.floor(mesh.indices.length / 3);
    for (let t = 0; t < totalTris; t++) {
      if (hiddenSet.has(t)) continue;
      filtered.push(mesh.indices[t * 3], mesh.indices[t * 3 + 1], mesh.indices[t * 3 + 2]);
    }
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(filtered), 1));
  } else {
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(mesh.indices), 1));
  }

  return geo;
}

async function buildThreeMaterialForExport(slot?: MaterialSlot): Promise<{
  material: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
}> {
  const textures: THREE.Texture[] = [];
  if (!slot) {
    return {
      material: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.7, metalness: 0.1 }),
      textures,
    };
  }

  const mat = new THREE.MeshStandardMaterial({
    name: slot.name,
    color: new THREE.Color(slot.tintIntensity > 0 ? '#ffffff' : slot.color2 || '#ffffff'),
    roughness: slot.roughness,
    metalness: slot.metalness,
    side: slot.nocull ? THREE.DoubleSide : THREE.FrontSide,
    transparent: slot.translucent,
    alphaTest: slot.alphatest ? 0.4 : 0,
  });

  if (slot.previewDataUrl || slot.paintLayerDataUrl || slot.decals?.some((d) => d.visible)) {
    try {
      const { canvas } = await compositeMaterialToCanvas(slot);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = true;
      tex.needsUpdate = true;
      mat.map = tex;
      textures.push(tex);
    } catch {
      // ignore broken texture
    }
  }

  return { material: mat, textures };
}

export async function exportMeshesToGLBBlob(
  meshes: ParsedSourceMesh[],
  materials: MaterialSlot[],
  model?: ParsedSourceModel | null
): Promise<Blob> {
  const group = new THREE.Group();
  const createdGeos: THREE.BufferGeometry[] = [];
  const createdMats: THREE.Material[] = [];
  const createdTexs: THREE.Texture[] = [];

  const activeSkin = model ? model.skinFamilies[model.activeSkinIndex] ?? model.skinFamilies[0] : null;

  for (const m of meshes) {
    const geo = buildBakedGeometryFromSourceMesh(m);
    createdGeos.push(geo);
    const matIdx = activeSkin?.textureIndices?.[m.materialIndex] ?? m.materialIndex;
    const slot = materials[matIdx] ?? materials[0];
    const { material, textures } = await buildThreeMaterialForExport(slot);
    createdMats.push(material);
    createdTexs.push(...textures);
    const threeMesh = new THREE.Mesh(geo, material);
    threeMesh.name = slugifySourceName(m.bodypartName || m.name);
    group.add(threeMesh);
  }

  try {
    const exporter = new GLTFExporter();
    const arrayBuffer = (await exporter.parseAsync(group, { binary: true })) as ArrayBuffer;
    return new Blob([arrayBuffer], { type: 'model/gltf-binary' });
  } finally {
    createdGeos.forEach((g) => g.dispose());
    createdMats.forEach((m) => m.dispose());
    createdTexs.forEach((t) => t.dispose());
  }
}

export async function exportAttachmentToGLBBlob(
  item: AttachmentItem,
  bones: SourceBone[],
  materialSlot?: MaterialSlot
): Promise<Blob> {
  const geo = buildGeometryFromCustomMesh(item.customMeshData);
  const safeBones = bones;
  const worldMats = computeBoneWorldMatrices(safeBones);
  const bone = safeBones.find((b) => b.name === item.targetBoneName) ?? safeBones[0];
  const boneWorld = bone ? (worldMats.get(bone.id) ?? new THREE.Matrix4()) : new THREE.Matrix4();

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
  const finalMat = boneWorld.clone().multiply(localMat);
  geo.applyMatrix4(finalMat);

  const { material, textures } = materialSlot
    ? await buildThreeMaterialForExport(materialSlot)
    : {
        material: new THREE.MeshStandardMaterial({
          name: slugifySourceName(item.name),
          color: new THREE.Color(item.color),
          roughness: item.roughness,
          metalness: item.metalness,
        }),
        textures: [] as THREE.Texture[],
      };

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = slugifySourceName(item.name);

  try {
    const exporter = new GLTFExporter();
    const arrayBuffer = (await exporter.parseAsync(mesh, { binary: true })) as ArrayBuffer;
    return new Blob([arrayBuffer], { type: 'model/gltf-binary' });
  } finally {
    geo.dispose();
    material.dispose();
    textures.forEach((t) => t.dispose());
  }
}

export function exportMeshesToOBJString(meshes: ParsedSourceMesh[]): string {
  const group = new THREE.Group();
  const createdGeos: THREE.BufferGeometry[] = [];
  const mat = new THREE.MeshBasicMaterial();

  try {
    for (const m of meshes) {
      const geo = buildBakedGeometryFromSourceMesh(m);
      createdGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = slugifySourceName(m.bodypartName || m.name);
      group.add(mesh);
    }
    const exporter = new OBJExporter();
    return exporter.parse(group);
  } finally {
    createdGeos.forEach((g) => g.dispose());
    mat.dispose();
  }
}

export function exportAttachmentToOBJString(item: AttachmentItem, bones: SourceBone[]): string {
  const geo = buildGeometryFromCustomMesh(item.customMeshData);
  const worldMats = computeBoneWorldMatrices(bones);
  const bone = bones.find((b) => b.name === item.targetBoneName) ?? bones[0];
  const boneWorld = bone ? (worldMats.get(bone.id) ?? new THREE.Matrix4()) : new THREE.Matrix4();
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
  geo.applyMatrix4(boneWorld.clone().multiply(localMat));

  const mat = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = slugifySourceName(item.name);
  try {
    return new OBJExporter().parse(mesh);
  } finally {
    geo.dispose();
    mat.dispose();
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportSingleMeshPackageZip(
  mesh: ParsedSourceMesh,
  model: ParsedSourceModel,
  materials: MaterialSlot[],
  namespace: string
): Promise<{ blob: Blob; fileName: string }> {
  const slug = slugifySourceName(mesh.bodypartName || mesh.name);
  const zip = new JSZip();
  const activeSkin = model.skinFamilies[model.activeSkinIndex] ?? model.skinFamilies[0];
  const matIdx = activeSkin?.textureIndices?.[mesh.materialIndex] ?? mesh.materialIndex;
  const mat = materials[matIdx] ?? materials[0];

  zip.file(`${slug}.smd`, generateMeshSubsetSMD(model, [mesh], mat?.name || 'body'));
  zip.file(`${slug}.obj`, exportMeshesToOBJString([mesh]));
  zip.file(`${slug}.glb`, await exportMeshesToGLBBlob([mesh], materials, model));

  if (mat) {
    const cleanMat = mat.name.replace(/\.vmt$/i, '');
    const ns = namespace.replace(/^models\//, '').replace(/\/+$/, '');
    zip.file(`${cleanMat}.vmt`, generateVMT(mat, ns));
    if (mat.previewDataUrl || mat.paintLayerDataUrl || mat.decals?.some((d) => d.visible)) {
      const encoded = await encodeMaterialToVTF(mat);
      zip.file(`${cleanMat}.vtf`, encoded.buffer);
      const { canvas } = await compositeMaterialToCanvas(mat);
      const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (pngBlob) zip.file(`${cleanMat}.png`, pngBlob);
    }
  }

  return {
    blob: await zip.generateAsync({ type: 'blob' }),
    fileName: `${slug}_parca_paketi.zip`,
  };
}

export async function exportSingleAttachmentPackageZip(
  item: AttachmentItem,
  bones: SourceBone[],
  materials: MaterialSlot[],
  namespace: string
): Promise<{ blob: Blob; fileName: string }> {
  const slug = slugifySourceName(item.name);
  const zip = new JSZip();
  const mat = item.materialId ? materials.find((m) => m.id === item.materialId) : undefined;
  const geo = buildGeometryFromCustomMesh(item.customMeshData);
  try {
    zip.file(`${slug}.smd`, generateAttachmentSMD(item, bones, geo, mat?.name || 'body'));
  } finally {
    geo.dispose();
  }
  zip.file(`${slug}.obj`, exportAttachmentToOBJString(item, bones));
  zip.file(`${slug}.glb`, await exportAttachmentToGLBBlob(item, bones, mat));

  if (mat) {
    const cleanMat = mat.name.replace(/\.vmt$/i, '');
    const ns = namespace.replace(/^models\//, '').replace(/\/+$/, '');
    zip.file(`${cleanMat}.vmt`, generateVMT(mat, ns));
    if (mat.previewDataUrl || mat.paintLayerDataUrl || mat.decals?.some((d) => d.visible)) {
      const encoded = await encodeMaterialToVTF(mat);
      zip.file(`${cleanMat}.vtf`, encoded.buffer);
      const { canvas } = await compositeMaterialToCanvas(mat);
      const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (pngBlob) zip.file(`${cleanMat}.png`, pngBlob);
    }
  }

  return {
    blob: await zip.generateAsync({ type: 'blob' }),
    fileName: `${slug}_parca_paketi.zip`,
  };
}
