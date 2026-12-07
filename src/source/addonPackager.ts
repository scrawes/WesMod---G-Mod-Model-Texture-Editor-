import JSZip from 'jszip';
import {
  AddonExportConfig,
  AttachmentItem,
  CustomMeshPayload,
  MaterialSlot,
  ParsedSourceMesh,
  ParsedSourceModel,
} from '../types/gmod';
import { buildGeometryFromCustomMesh } from './meshImporter';
import {
  generateAttachmentSMD,
  generateMeshSubsetSMD,
  generateQC,
  generateReferenceSMD,
  slugifySourceName,
} from './smdCodec';
import { encodeImageToVTF, encodeMaterialToVTF, generateVMT } from './vtfCodec';

export function shouldIncludeOriginalMdlBinaries(
  config: AddonExportConfig,
  model: ParsedSourceModel,
  attachments: AttachmentItem[]
): boolean {
  if (typeof config.qcIncludeOriginalMdlBinaries === 'boolean') {
    return config.qcIncludeOriginalMdlBinaries;
  }
  const hasEdits =
    attachments.some((a) => a.visible) ||
    model.meshes.some(
      (m) =>
        (m.hiddenTriangles && m.hiddenTriangles.length > 0) ||
        (m.inflateOffset && Math.abs(m.inflateOffset) > 0.0001) ||
        Boolean(m.vertexOffsets) ||
        Boolean(m.transform) ||
        m.id.startsWith('outfit_')
    );
  return !hasEdits;
}

export function generateAutorunLua(config: AddonExportConfig): string {
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = config.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
  const mdlPath = `models/${ns}/${safeId}.mdl`;
  const handsPath = config.cArmsModel.trim() || 'models/weapons/c_arms_citizen.mdl';

  return `if SERVER then
    AddCSLuaFile()
end

player_manager.AddValidModel("${config.displayName}", "${mdlPath}")
player_manager.AddValidHands("${config.displayName}", "${handsPath}", 0, "00000000")
list.Set("PlayerOptionsModel", "${config.displayName}", "${mdlPath}")
`;
}

export function generateFastDLLua(
  config: AddonExportConfig,
  materials: MaterialSlot[],
  namespace: string
): string {
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = namespace.replace(/^models\//, '').replace(/\/+$/, '');

  if (config.fastDlMode === 'workshop' && config.workshopId.trim()) {
    return `if SERVER then
    resource.AddWorkshop("${config.workshopId.trim()}")
end
`;
  }

  if (config.fastDlMode === 'none') {
    return `-- FastDL devre dışı bırakıldı. İstemciler dosyaları sunucu koleksiyonundan çekecek.\n`;
  }

  const lines: string[] = [
    `if SERVER then`,
    `    resource.AddFile("models/${ns}/${safeId}.mdl")`,
    `    resource.AddFile("models/${ns}/${safeId}.vvd")`,
    `    resource.AddFile("models/${ns}/${safeId}.dx90.vtx")`,
    `    resource.AddFile("models/${ns}/${safeId}.phy")`,
  ];

  for (const mat of materials) {
    const matName = mat.name.replace(/\.vmt$/i, '');
    lines.push(`    resource.AddFile("materials/models/${ns}/${matName}.vmt")`);
    lines.push(`    resource.AddFile("materials/models/${ns}/${matName}.vtf")`);
    if (mat.bumpmapDataUrl || mat.bumpmapVtfBuffer) {
      lines.push(`    resource.AddFile("materials/models/${ns}/${matName}_n.vtf")`);
    }
    if (mat.phongMaskDataUrl || mat.phongMaskVtfBuffer) {
      lines.push(`    resource.AddFile("materials/models/${ns}/${matName}_phong.vtf")`);
    }
    if (mat.selfIllumDataUrl || mat.selfIllumVtfBuffer) {
      lines.push(`    resource.AddFile("materials/models/${ns}/${matName}_illum.vtf")`);
    }
    if (mat.detailDataUrl || mat.detailVtfBuffer) {
      lines.push(`    resource.AddFile("materials/models/${ns}/${matName}_detail.vtf")`);
    }
  }

  lines.push(`end`);
  return lines.join('\n') + '\n';
}

export function generateDarkRPLua(
  config: AddonExportConfig,
  model?: ParsedSourceModel | null
): string {
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = config.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
  const mdlPath = `models/${ns}/${safeId}.mdl`;

  const hex = config.darkrpColor.replace('#', '');
  const r = parseInt(hex.slice(0, 2) || '30', 16);
  const g = parseInt(hex.slice(2, 4) || '100', 16);
  const b = parseInt(hex.slice(4, 6) || '200', 16);

  const weaponsList = config.darkrpWeapons
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => `"${w}"`)
    .join(', ');

  const bgCalls = model
    ? model.bodygroups
        .map(
          (bg) =>
            `            ply:SetBodygroup(${bg.index}, ${bg.activeIndex}) -- ${bg.name}: ${bg.options[bg.activeIndex]?.name ?? ''}`
        )
        .join('\n')
    : '';

  const skinLine = model ? `            ply:SetSkin(${model.activeSkinIndex})` : `            ply:SetSkin(0)`;
  const scaleLine =
    config.hogwartsModelScale && Math.abs(config.hogwartsModelScale - 1) > 0.01
      ? `\n            ply:SetModelScale(${config.hogwartsModelScale.toFixed(2)}, 0)`
      : '';
  const hpLine =
    config.hogwartsMaxHealth && config.hogwartsMaxHealth !== 100
      ? `\n            ply:SetMaxHealth(${config.hogwartsMaxHealth})\n            ply:SetHealth(${config.hogwartsMaxHealth})`
      : '';
  const armorLine =
    config.hogwartsArmor > 0
      ? `\n            ply:SetArmor(${config.hogwartsArmor})`
      : '';
  const speedLine =
    config.hogwartsRunSpeed && config.hogwartsRunSpeed !== 240
      ? `\n            ply:SetRunSpeed(${config.hogwartsRunSpeed})`
      : '';

  if (config.gamemodePreset === 'hogwartsrp') {
    return `-- HogwartsRP Meslek & Karakter Konfigürasyonu (${config.hogwartsHouse.toUpperCase()})
${config.darkrpTeam} = DarkRP.createJob("${config.darkrpJobName}", {
    color = Color(${r}, ${g}, ${b}, 255),
    model = {
        "${mdlPath}"
    },
    description = [[${config.darkrpDescription}]],
    weapons = {${weaponsList}},
    command = "${config.darkrpCommand}",
    max = ${config.darkrpMax},
    salary = ${config.darkrpSalary},
    admin = 0,
    vote = false,
    hasLicense = false,
    category = "${config.darkrpCategory}",
    house = "${config.hogwartsHouse}",
    rank = "${config.hogwartsRank}",
    PlayerSpawn = function(ply)
        timer.Simple(0.1, function()
            if not IsValid(ply) then return end
${skinLine}${bgCalls ? `\n${bgCalls}` : ''}${scaleLine}${hpLine}${armorLine}${speedLine}
        end)
    end,
})
`;
  }

  return `${config.darkrpTeam} = DarkRP.createJob("${config.darkrpJobName}", {
    color = Color(${r}, ${g}, ${b}, 255),
    model = {
        "${mdlPath}"
    },
    description = [[${config.darkrpDescription}]],
    weapons = {${weaponsList}},
    command = "${config.darkrpCommand}",
    max = ${config.darkrpMax},
    salary = ${config.darkrpSalary},
    admin = 0,
    vote = false,
    hasLicense = true,
    category = "${config.darkrpCategory}",
    PlayerSpawn = function(ply)
        timer.Simple(0.1, function()
            if not IsValid(ply) then return end
${skinLine}${bgCalls ? `\n${bgCalls}` : ''}
        end)
    end,
})
`;
}

export function generateAddonJson(config: AddonExportConfig): string {
  return JSON.stringify(
    {
      title: config.addonTitle || config.displayName,
      type: 'model',
      tags: ['roleplay', 'fantasy'],
      ignore: ['*.psd', '*.vcproj', '*.svn*', 'source_compile/*'],
    },
    null,
    2
  );
}

export function generateCompileBat(config: AddonExportConfig): string {
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  return `@echo off
setlocal enabledelayedexpansion
title GMod Model Forge - Otomatik Derleyici

echo [1/3] Steam Garry's Mod bin klasoru araniyor...
set "GMOD_BIN="
for %%D in (C D E F) do (
    if exist "%%D:\\Program Files (x86)\\Steam\\steamapps\\common\\GarrysMod\\bin\\studiomdl.exe" (
        set "GMOD_BIN=%%D:\\Program Files (x86)\\Steam\\steamapps\\common\\GarrysMod\\bin"
    )
    if exist "%%D:\\SteamLibrary\\steamapps\\common\\GarrysMod\\bin\\studiomdl.exe" (
        set "GMOD_BIN=%%D:\\SteamLibrary\\steamapps\\common\\GarrysMod\\bin"
    )
)

if "%GMOD_BIN%"=="" (
    echo [HATA] studiomdl.exe otomatik bulunamadi.
    set /p "GMOD_BIN=GarrysMod\\bin klasor yolunu yapistirin: "
)

set "GMOD_GAME=%GMOD_BIN%\\..\\garrysmod"
set "ADDON_ROOT=%~dp0.."

echo [2/3] .qc dosyasi .mdl olarak derleniyor...
"%GMOD_BIN%\\studiomdl.exe" -game "%GMOD_GAME%" -nop4 -verbose "%~dp0${safeId}.qc"

if errorlevel 1 (
    echo [HATA] Derleme sirasinda sorun olustu.
    pause
    exit /b 1
)

echo [3/3] Derlenen dosyalar addon klasorune kopyalaniyor ve .gma paketleniyor...
if exist "%GMOD_GAME%\\models\\${config.modelNamespace.replace(/^models\//, '').replace(/\//g, '\\')}\\${safeId}.mdl" (
    mkdir "%ADDON_ROOT%\\models\\${config.modelNamespace.replace(/^models\//, '').replace(/\//g, '\\')}" 2>nul
    xcopy /Y "%GMOD_GAME%\\models\\${config.modelNamespace.replace(/^models\//, '').replace(/\//g, '\\')}\\${safeId}.*" "%ADDON_ROOT%\\models\\${config.modelNamespace.replace(/^models\//, '').replace(/\//g, '\\')}\\"
)

if exist "%GMOD_BIN%\\gmad.exe" (
    "%GMOD_BIN%\\gmad.exe" create -folder "%ADDON_ROOT%" -out "%ADDON_ROOT%\\..\\${safeId}.gma"
)

echo [TAMAM] Islem bitti! Addon klasoru GMod'a yuklenmeye hazir.
pause
`;
}

export interface PackageFileEntry {
  path: string;
  kind: 'lua' | 'material' | 'model' | 'source' | 'meta';
}

export function previewPackageEntries(
  config: AddonExportConfig,
  model: ParsedSourceModel,
  materials: MaterialSlot[],
  attachments: AttachmentItem[]
): PackageFileEntry[] {
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = config.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
  const entries: PackageFileEntry[] = [
    { path: 'addon.json', kind: 'meta' },
    { path: `lua/autorun/${safeId}_playermodel.lua`, kind: 'lua' },
  ];

  if (config.fastDlMode !== 'none') {
    entries.push({ path: `lua/autorun/server/${safeId}_fastdl.lua`, kind: 'lua' });
  }

  for (const mat of materials) {
    const mName = mat.name.replace(/\.vmt$/i, '');
    entries.push({ path: `materials/models/${ns}/${mName}.vmt`, kind: 'material' });
    entries.push({ path: `materials/models/${ns}/${mName}.vtf`, kind: 'material' });
    if (mat.bumpmapDataUrl || mat.bumpmapVtfBuffer) {
      entries.push({ path: `materials/models/${ns}/${mName}_n.vtf`, kind: 'material' });
    }
    if (mat.phongMaskDataUrl || mat.phongMaskVtfBuffer) {
      entries.push({ path: `materials/models/${ns}/${mName}_phong.vtf`, kind: 'material' });
    }
    if (mat.selfIllumDataUrl || mat.selfIllumVtfBuffer) {
      entries.push({ path: `materials/models/${ns}/${mName}_illum.vtf`, kind: 'material' });
    }
    if (mat.detailDataUrl || mat.detailVtfBuffer) {
      entries.push({ path: `materials/models/${ns}/${mName}_detail.vtf`, kind: 'material' });
    }
  }

  if (shouldIncludeOriginalMdlBinaries(config, model, attachments)) {
    Object.keys(model.rawFiles).forEach((fname) => {
      const extMatch = fname.match(/(\.mdl|\.vvd|\.dx90\.vtx|\.phy)$/i);
      if (extMatch) {
        entries.push({ path: `models/${ns}/${safeId}${extMatch[1].toLowerCase()}`, kind: 'model' });
      }
    });
  }

  entries.push(
    { path: `source_compile/${safeId}.qc`, kind: 'source' },
    { path: `source_compile/${safeId}_reference.smd`, kind: 'source' },
    { path: 'source_compile/compile_and_pack.bat', kind: 'source' }
  );

  for (const bg of model.bodygroups) {
    const bgSlug = slugifySourceName(bg.name);
    for (const opt of bg.options) {
      if (opt.isBlank) continue;
      const optSlug = slugifySourceName(opt.name);
      entries.push({ path: `source_compile/${bgSlug}_${optSlug}.smd`, kind: 'source' });
    }
  }

  attachments
    .filter((a) => a.visible)
    .forEach((a) => {
      const slug = slugifySourceName(a.name);
      entries.push({ path: `source_compile/gear_${slug}.smd`, kind: 'source' });
    });

  return entries;
}

export async function buildAddonZipBlob(
  config: AddonExportConfig,
  model: ParsedSourceModel,
  materials: MaterialSlot[],
  attachments: AttachmentItem[]
): Promise<{ blob: Blob; fileName: string; entries: PackageFileEntry[] }> {
  const zip = new JSZip();
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = config.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
  const root = zip.folder(safeId)!;

  root.file('addon.json', generateAddonJson(config));
  root.file(`lua/autorun/${safeId}_playermodel.lua`, generateAutorunLua(config));

  if (config.fastDlMode !== 'none') {
    root.file(`lua/autorun/server/${safeId}_fastdl.lua`, generateFastDLLua(config, materials, ns));
  }

  for (const mat of materials) {
    const mName = mat.name.replace(/\.vmt$/i, '');
    root.file(`materials/models/${ns}/${mName}.vmt`, generateVMT(mat, ns));

    const hasTextureEdits =
      mat.tintIntensity > 0 ||
      mat.brightness !== 0 ||
      mat.contrast !== 1 ||
      mat.saturation !== 1 ||
      Boolean(mat.paintLayerDataUrl) ||
      Boolean(mat.decals?.some((d) => d.visible));

    if (mat.vtfBuffer && !hasTextureEdits) {
      root.file(`materials/models/${ns}/${mName}.vtf`, mat.vtfBuffer);
    } else if (
      mat.previewDataUrl ||
      mat.paintLayerDataUrl ||
      mat.decals?.some((d) => d.visible)
    ) {
      const encoded = await encodeMaterialToVTF(mat);
      root.file(`materials/models/${ns}/${mName}.vtf`, encoded.buffer);
    }

    if (mat.bumpmapVtfBuffer) {
      root.file(`materials/models/${ns}/${mName}_n.vtf`, mat.bumpmapVtfBuffer);
    } else if (mat.bumpmapDataUrl) {
      const enc = await encodeImageToVTF(mat.bumpmapDataUrl);
      root.file(`materials/models/${ns}/${mName}_n.vtf`, enc.buffer);
    }

    if (mat.phongMaskVtfBuffer) {
      root.file(`materials/models/${ns}/${mName}_phong.vtf`, mat.phongMaskVtfBuffer);
    } else if (mat.phongMaskDataUrl) {
      const enc = await encodeImageToVTF(mat.phongMaskDataUrl);
      root.file(`materials/models/${ns}/${mName}_phong.vtf`, enc.buffer);
    }

    if (mat.selfIllumVtfBuffer) {
      root.file(`materials/models/${ns}/${mName}_illum.vtf`, mat.selfIllumVtfBuffer);
    } else if (mat.selfIllumDataUrl) {
      const enc = await encodeImageToVTF(mat.selfIllumDataUrl);
      root.file(`materials/models/${ns}/${mName}_illum.vtf`, enc.buffer);
    }

    if (mat.detailVtfBuffer) {
      root.file(`materials/models/${ns}/${mName}_detail.vtf`, mat.detailVtfBuffer);
    } else if (mat.detailDataUrl) {
      const enc = await encodeImageToVTF(mat.detailDataUrl);
      root.file(`materials/models/${ns}/${mName}_detail.vtf`, enc.buffer);
    }
  }

  if (shouldIncludeOriginalMdlBinaries(config, model, attachments)) {
    Object.entries(model.rawFiles).forEach(([fname, buf]) => {
      const extMatch = fname.match(/(\.mdl|\.vvd|\.dx90\.vtx|\.phy)$/i);
      if (extMatch) {
        root.file(`models/${ns}/${safeId}${extMatch[1].toLowerCase()}`, buf);
      }
    });
  }

  const srcFolder = root.folder('source_compile')!;
  const matFallback = materials[0]?.name || 'body';
  srcFolder.file(`${safeId}.qc`, generateQC(config, attachments, model));
  srcFolder.file(`${safeId}_reference.smd`, generateReferenceSMD(model, matFallback));
  srcFolder.file('compile_and_pack.bat', generateCompileBat(config));

  for (const bg of model.bodygroups) {
    const bgSlug = slugifySourceName(bg.name);
    for (const opt of bg.options) {
      if (opt.isBlank) continue;
      const optSlug = slugifySourceName(opt.name);
      const optKeys = new Set(opt.meshKeys);
      const optMeshes = model.meshes.filter((m) => {
        const baseKey = m.name.replace(/_me_\d+$/, '');
        return optKeys.has(m.name) || optKeys.has(baseKey);
      });
      srcFolder.file(
        `${bgSlug}_${optSlug}.smd`,
        generateMeshSubsetSMD(model, optMeshes, matFallback)
      );
    }
  }

  const visibleGear = attachments.filter((a) => a.visible);
  for (const item of visibleGear) {
    const slug = slugifySourceName(item.name);
    const geo = buildGeometryFromCustomMesh(item.customMeshData);
    const itemMat =
      (item.materialId && materials.find((m) => m.id === item.materialId)?.name) || matFallback;
    const smdText = generateAttachmentSMD(item, model.bones, geo, itemMat);
    geo.dispose();
    srcFolder.file(`gear_${slug}.smd`, smdText);
  }

  // Lossless workspace snapshot so re-importing this ZIP restores bodygroups, paint layers, decals & sculpt edits
  srcFolder.file('forge_project.json', serializeForgeProject(config, model, materials, attachments));

  const blob = await zip.generateAsync({ type: 'blob' });
  const entries = previewPackageEntries(config, model, materials, attachments);

  return {
    blob,
    fileName: `${safeId}_gmod_addon.zip`,
    entries,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunk = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, i + chunk);
    bin += String.fromCharCode(...sub);
  }
  return btoa(bin);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function float32ToBase64(arr: Float32Array): string {
  return uint8ToBase64(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}
function base64ToFloat32(b64: string): Float32Array {
  const u8 = base64ToUint8(b64);
  return new Float32Array(u8.buffer, u8.byteOffset, Math.floor(u8.byteLength / 4));
}

function uint32ToBase64(arr: Uint32Array): string {
  return uint8ToBase64(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}
function base64ToUint32(b64: string): Uint32Array {
  const u8 = base64ToUint8(b64);
  return new Uint32Array(u8.buffer, u8.byteOffset, Math.floor(u8.byteLength / 4));
}

function uint16ToBase64(arr: Uint16Array): string {
  return uint8ToBase64(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
}
function base64ToUint16(b64: string): Uint16Array {
  const u8 = base64ToUint8(b64);
  return new Uint16Array(u8.buffer, u8.byteOffset, Math.floor(u8.byteLength / 2));
}

export function serializeForgeProject(
  config: AddonExportConfig,
  model: ParsedSourceModel,
  materials: MaterialSlot[],
  attachments: AttachmentItem[]
): string {
  const serializedMeshes = model.meshes.map((m) => ({
    id: m.id,
    name: m.name,
    bodypartName: m.bodypartName,
    materialIndex: m.materialIndex,
    positionsB64: float32ToBase64(m.positions),
    normalsB64: float32ToBase64(m.normals),
    uvsB64: float32ToBase64(m.uvs),
    indicesB64: uint32ToBase64(m.indices),
    skinIndicesB64: uint16ToBase64(m.skinIndices),
    skinWeightsB64: float32ToBase64(m.skinWeights),
    visible: m.visible,
    transform: m.transform,
    hiddenTriangles: m.hiddenTriangles,
    inflateOffset: m.inflateOffset,
    vertexOffsetsB64: m.vertexOffsets ? float32ToBase64(m.vertexOffsets) : undefined,
  }));

  const serializedAttachments = attachments.map((a) => ({
    ...a,
    customMeshData: {
      name: a.customMeshData.name,
      format: a.customMeshData.format,
      triangleCount: a.customMeshData.triangleCount,
      rawCenter: a.customMeshData.rawCenter,
      rawSize: a.customMeshData.rawSize,
      isWorldPosed: a.customMeshData.isWorldPosed,
      positionsB64: float32ToBase64(a.customMeshData.positions),
      normalsB64: float32ToBase64(a.customMeshData.normals),
      uvsB64: float32ToBase64(a.customMeshData.uvs),
      indicesB64: a.customMeshData.indices ? uint32ToBase64(a.customMeshData.indices) : undefined,
    },
  }));

  const serializedMaterials = materials.map((m) => ({
    ...m,
    vtfBuffer: undefined,
    bumpmapVtfBuffer: undefined,
    phongMaskVtfBuffer: undefined,
    selfIllumVtfBuffer: undefined,
    detailVtfBuffer: undefined,
  }));

  return JSON.stringify({
    forgeVersion: 2,
    exportConfig: config,
    model: {
      sourceType: model.sourceType,
      isStandaloneViewer: model.isStandaloneViewer,
      modelName: model.modelName,
      internalPath: model.internalPath,
      mdlVersion: model.mdlVersion,
      checksum: model.checksum,
      bones: model.bones,
      cdMaterials: model.cdMaterials,
      textureNames: model.textureNames,
      bodygroups: model.bodygroups,
      skinFamilies: model.skinFamilies,
      activeSkinIndex: model.activeSkinIndex,
      warnings: model.warnings,
      meshes: serializedMeshes,
    },
    materials: serializedMaterials,
    attachments: serializedAttachments,
  });
}

export function deserializeForgeProject(jsonText: string): {
  config: AddonExportConfig;
  model: ParsedSourceModel;
  materials: MaterialSlot[];
  attachments: AttachmentItem[];
} | null {
  try {
    const raw = JSON.parse(jsonText);
    if (!raw || raw.forgeVersion !== 2 || !raw.model) return null;

    const meshes: ParsedSourceMesh[] = (raw.model.meshes ?? []).map(
      (m: Record<string, unknown>) => ({
        id: String(m.id),
        name: String(m.name),
        bodypartName: String(m.bodypartName ?? m.name),
        materialIndex: Number(m.materialIndex ?? 0),
        positions: base64ToFloat32(String(m.positionsB64)),
        normals: base64ToFloat32(String(m.normalsB64)),
        uvs: base64ToFloat32(String(m.uvsB64)),
        indices: base64ToUint32(String(m.indicesB64)),
        skinIndices: base64ToUint16(String(m.skinIndicesB64)),
        skinWeights: base64ToFloat32(String(m.skinWeightsB64)),
        visible: m.visible as boolean | undefined,
        transform: m.transform as ParsedSourceMesh['transform'],
        hiddenTriangles: m.hiddenTriangles as number[] | undefined,
        inflateOffset: m.inflateOffset as number | undefined,
        vertexOffsets: m.vertexOffsetsB64
          ? base64ToFloat32(String(m.vertexOffsetsB64))
          : undefined,
      })
    );

    const attachments: AttachmentItem[] = (raw.attachments ?? []).map(
      (a: Record<string, unknown>) => {
        const cm = a.customMeshData as Record<string, unknown>;
        const payload: CustomMeshPayload = {
          name: String(cm.name),
          format: cm.format as CustomMeshPayload['format'],
          triangleCount: Number(cm.triangleCount ?? 0),
          rawCenter: cm.rawCenter as [number, number, number] | undefined,
          rawSize: cm.rawSize as [number, number, number] | undefined,
          isWorldPosed: cm.isWorldPosed as boolean | undefined,
          positions: base64ToFloat32(String(cm.positionsB64)),
          normals: base64ToFloat32(String(cm.normalsB64)),
          uvs: base64ToFloat32(String(cm.uvsB64)),
          indices: cm.indicesB64 ? base64ToUint32(String(cm.indicesB64)) : undefined,
        };
        return {
          ...(a as unknown as AttachmentItem),
          customMeshData: payload,
        };
      }
    );

    const model: ParsedSourceModel = {
      sourceType: raw.model.sourceType,
      isStandaloneViewer: raw.model.isStandaloneViewer,
      modelName: raw.model.modelName,
      internalPath: raw.model.internalPath,
      mdlVersion: raw.model.mdlVersion,
      checksum: raw.model.checksum,
      bones: raw.model.bones ?? [],
      cdMaterials: raw.model.cdMaterials ?? [],
      textureNames: raw.model.textureNames ?? [],
      bodygroups: raw.model.bodygroups ?? [],
      skinFamilies: raw.model.skinFamilies ?? [],
      activeSkinIndex: raw.model.activeSkinIndex ?? 0,
      meshes,
      warnings: raw.model.warnings ?? [],
      rawFiles: {},
    };

    return {
      config: raw.exportConfig as AddonExportConfig,
      model,
      materials: (raw.materials ?? []) as MaterialSlot[],
      attachments,
    };
  } catch {
    return null;
  }
}

export async function generateSinglePackageEntryData(
  entryPath: string,
  config: AddonExportConfig,
  model: ParsedSourceModel,
  materials: MaterialSlot[],
  attachments: AttachmentItem[]
): Promise<{ data: Uint8Array | string; fileName: string } | null> {
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  const ns = config.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
  const fileName = entryPath.split('/').pop() || entryPath;
  const matFallback = materials[0]?.name || 'body';

  if (entryPath === 'addon.json') {
    return { data: generateAddonJson(config), fileName };
  }
  if (entryPath === `lua/autorun/${safeId}_playermodel.lua`) {
    return { data: generateAutorunLua(config), fileName };
  }
  if (entryPath === `lua/autorun/server/${safeId}_fastdl.lua`) {
    return { data: generateFastDLLua(config, materials, ns), fileName };
  }
  if (entryPath === `source_compile/${safeId}.qc`) {
    return { data: generateQC(config, attachments, model), fileName };
  }
  if (entryPath === `source_compile/${safeId}_reference.smd`) {
    return { data: generateReferenceSMD(model, matFallback), fileName };
  }
  if (entryPath === 'source_compile/compile_and_pack.bat') {
    return { data: generateCompileBat(config), fileName };
  }

  for (const mat of materials) {
    const mName = mat.name.replace(/\.vmt$/i, '');
    if (entryPath === `materials/models/${ns}/${mName}.vmt`) {
      return { data: generateVMT(mat, ns), fileName };
    }
    if (entryPath === `materials/models/${ns}/${mName}.vtf`) {
      const hasEdits =
        mat.tintIntensity > 0 ||
        mat.brightness !== 0 ||
        mat.contrast !== 1 ||
        mat.saturation !== 1 ||
        Boolean(mat.paintLayerDataUrl) ||
        Boolean(mat.decals?.some((d) => d.visible));
      if (mat.vtfBuffer && !hasEdits) {
        return { data: mat.vtfBuffer, fileName };
      }
      if (mat.previewDataUrl || mat.paintLayerDataUrl || mat.decals?.some((d) => d.visible)) {
        const enc = await encodeMaterialToVTF(mat);
        return { data: enc.buffer, fileName };
      }
      return null;
    }
    if (entryPath === `materials/models/${ns}/${mName}_n.vtf`) {
      if (mat.bumpmapVtfBuffer) return { data: mat.bumpmapVtfBuffer, fileName };
      if (mat.bumpmapDataUrl) return { data: (await encodeImageToVTF(mat.bumpmapDataUrl)).buffer, fileName };
    }
    if (entryPath === `materials/models/${ns}/${mName}_phong.vtf`) {
      if (mat.phongMaskVtfBuffer) return { data: mat.phongMaskVtfBuffer, fileName };
      if (mat.phongMaskDataUrl) return { data: (await encodeImageToVTF(mat.phongMaskDataUrl)).buffer, fileName };
    }
    if (entryPath === `materials/models/${ns}/${mName}_illum.vtf`) {
      if (mat.selfIllumVtfBuffer) return { data: mat.selfIllumVtfBuffer, fileName };
      if (mat.selfIllumDataUrl) return { data: (await encodeImageToVTF(mat.selfIllumDataUrl)).buffer, fileName };
    }
    if (entryPath === `materials/models/${ns}/${mName}_detail.vtf`) {
      if (mat.detailVtfBuffer) return { data: mat.detailVtfBuffer, fileName };
      if (mat.detailDataUrl) return { data: (await encodeImageToVTF(mat.detailDataUrl)).buffer, fileName };
    }
  }

  for (const [fname, buf] of Object.entries(model.rawFiles)) {
    const extMatch = fname.match(/(\.mdl|\.vvd|\.dx90\.vtx|\.phy)$/i);
    if (extMatch && entryPath === `models/${ns}/${safeId}${extMatch[1].toLowerCase()}`) {
      return { data: buf, fileName };
    }
  }

  for (const bg of model.bodygroups) {
    const bgSlug = slugifySourceName(bg.name);
    for (const opt of bg.options) {
      if (opt.isBlank) continue;
      const optSlug = slugifySourceName(opt.name);
      if (entryPath === `source_compile/${bgSlug}_${optSlug}.smd`) {
        const optKeys = new Set(opt.meshKeys);
        const optMeshes = model.meshes.filter((m) => {
          const baseKey = m.name.replace(/_me_\d+$/, '');
          return optKeys.has(m.name) || optKeys.has(baseKey);
        });
        return { data: generateMeshSubsetSMD(model, optMeshes, matFallback), fileName };
      }
    }
  }

  for (const item of attachments.filter((a) => a.visible)) {
    const slug = slugifySourceName(item.name);
    if (entryPath === `source_compile/gear_${slug}.smd`) {
      const geo = buildGeometryFromCustomMesh(item.customMeshData);
      const itemMat =
        (item.materialId && materials.find((m) => m.id === item.materialId)?.name) || matFallback;
      const smdText = generateAttachmentSMD(item, model.bones, geo, itemMat);
      geo.dispose();
      return { data: smdText, fileName };
    }
  }

  return null;
}

export async function buildSelectedEntriesZipBlob(
  selectedPaths: string[],
  config: AddonExportConfig,
  model: ParsedSourceModel,
  materials: MaterialSlot[],
  attachments: AttachmentItem[]
): Promise<{ blob: Blob; fileName: string; count: number }> {
  const zip = new JSZip();
  const safeId = config.modelId.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase() || 'custom_pm';
  let count = 0;

  for (const path of selectedPaths) {
    const res = await generateSinglePackageEntryData(path, config, model, materials, attachments);
    if (res) {
      zip.file(path, res.data);
      count++;
    }
  }

  return {
    blob: await zip.generateAsync({ type: 'blob' }),
    fileName: `${safeId}_secili_dosyalar.zip`,
    count,
  };
}

