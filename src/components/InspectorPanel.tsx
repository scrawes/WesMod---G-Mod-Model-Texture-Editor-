import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bone,
  Brush,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FolderPlus,
  Layers,
  Link2,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import {
  AddonExportConfig,
  AttachmentItem,
  BrushSettings,
  GpuDeviceInfo,
  MaterialSlot,
  ParsedSourceMesh,
  ParsedSourceModel,
  SelectionTarget,
  StudioRenderSettings,
  TextureDecalLayer,
  ViewportToolMode,
  WorkspaceTab,
} from '../types/gmod';
import { PlacementSlot } from '../source/autoAlign';
import { encodeImageToVTF, encodeMaterialToVTF, generateVMT } from '../source/vtfCodec';
import {
  generateAttachmentSMD,
  generateMeshSubsetSMD,
  generateQC,
  QcFixAction,
  slugifySourceName,
  validateModelForQC,
} from '../source/smdCodec';
import { buildGeometryFromCustomMesh } from '../source/meshImporter';
import {
  exportAttachmentToGLBBlob,
  exportAttachmentToOBJString,
  exportMeshesToGLBBlob,
  exportMeshesToOBJString,
  exportSingleAttachmentPackageZip,
  exportSingleMeshPackageZip,
  triggerBlobDownload,
} from '../source/partExporter';
import { TexturePaintStudio } from './TexturePaintStudio';
import { RenderStudioPanel } from './RenderStudioPanel';

interface InspectorPanelProps {
  activeTab: WorkspaceTab;
  model: ParsedSourceModel | null;
  attachments: AttachmentItem[];
  selection: SelectionTarget;
  selectedBoneName: string;
  materials: MaterialSlot[];
  focusedMaterialId: string | null;
  exportConfig: AddonExportConfig;
  toolMode: ViewportToolMode;
  brushSettings: BrushSettings;
  activeStampDataUrl: string;
  activeStampName: string;
  canUndoPaint: boolean;
  canUndoMeshMask: boolean;
  gpuInfo: GpuDeviceInfo;
  studioSettings: StudioRenderSettings;
  onUpdateStudioSettings: (patch: Partial<StudioRenderSettings>) => void;
  onCaptureGpuRender: () => Promise<string>;
  onCaptureContactSheet: () => Promise<string>;
  onOptimizeTextures: () => Promise<void>;
  onPurgeHiddenMeshes: () => void;
  onChangeTab: (tab: WorkspaceTab) => void;
  onChangeToolMode: (mode: ViewportToolMode) => void;
  onChangeBrush: (patch: Partial<BrushSettings>) => void;
  onSelectStampAsset: (name: string, dataUrl: string) => void;
  onCommitPaintCanvas: (materialId: string, paintDataUrl: string, pushUndo: boolean) => void;
  onUndoPaint: (materialId: string) => void;
  onAddDecal: (materialId: string, decal: TextureDecalLayer) => void;
  onUpdateDecal: (materialId: string, decalId: string, patch: Partial<TextureDecalLayer>) => void;
  onRemoveDecal: (materialId: string, decalId: string) => void;
  onUndoMeshMask: () => void;
  onAutoHideCoveredBody: () => void;
  onOpenBoneMapper: () => void;
  onAttachValveBipedSkeleton: () => void;
  onUpdateExportConfig: (patch: Partial<AddonExportConfig>) => void;
  onSelectTarget: (target: SelectionTarget) => void;
  onImportAccessoryFiles: (files: FileList | File[], replaceMeshId?: string) => void;
  onImportFromAnotherAddon: (files: FileList) => void;
  onUpdateMesh: (id: string, patch: Partial<ParsedSourceMesh>) => void;
  onDeleteMesh: (id: string) => void;
  onUpdateAttachment: (id: string, patch: Partial<AttachmentItem>) => void;
  onAutoAlignAttachment: (id: string) => void;
  onPlaceAttachmentAtSlot: (id: string, slot: PlacementSlot) => void;
  onFlipAttachmentYaw: (id: string, deltaYawDeg: number) => void;
  onPromoteAttachmentToBodygroup: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  onAddMaterialSlot: () => void;
  onDuplicateMaterialSlot: (id: string) => void;
  onDeleteMaterialSlot: (id: string) => void;
  onUpdateMaterial: (id: string, patch: Partial<MaterialSlot>) => void;
  onUploadMaterialTexture: (id: string, file: File) => void;
  onUploadMaterialAuxMap: (
    id: string,
    kind: 'bumpmap' | 'phong' | 'selfillum' | 'detail',
    file: File
  ) => void;
  onAutoMatchMaterials: () => void;
  onAutoMatchTexturesFromFiles: (files: FileList) => void;
  onFixQcIssue: (action: QcFixAction) => void;
  onOpenMaterialEditor: (matId: string) => void;
  onCreateMaterialForAttachment: (attachmentId: string) => void;
}

const PLACEMENT_SLOTS: { slot: PlacementSlot; label: string }[] = [
  { slot: 'face_mask', label: 'Yüz / Maske' },
  { slot: 'glasses', label: 'Göz / Gözlük' },
  { slot: 'hat', label: 'Şapka / Üst' },
  { slot: 'neck', label: 'Boyun / Atkı' },
  { slot: 'back_cape', label: 'Sırt / Pelerin' },
  { slot: 'torso', label: 'Gövde / Kıyafet' },
  { slot: 'right_hand', label: 'Sağ El' },
  { slot: 'left_hand', label: 'Sol El' },
  { slot: 'raw_world', label: 'Orijinal Konum' },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  activeTab,
  model,
  attachments,
  selection,
  selectedBoneName,
  materials,
  focusedMaterialId,
  exportConfig,
  toolMode,
  brushSettings,
  activeStampDataUrl,
  activeStampName,
  canUndoPaint,
  canUndoMeshMask,
  gpuInfo,
  studioSettings,
  onUpdateStudioSettings,
  onCaptureGpuRender,
  onCaptureContactSheet,
  onOptimizeTextures,
  onPurgeHiddenMeshes,
  onChangeTab,
  onChangeToolMode,
  onChangeBrush,
  onSelectStampAsset,
  onCommitPaintCanvas,
  onUndoPaint,
  onAddDecal,
  onUpdateDecal,
  onRemoveDecal,
  onUndoMeshMask,
  onAutoHideCoveredBody,
  onOpenBoneMapper,
  onAttachValveBipedSkeleton,
  onUpdateExportConfig,
  onSelectTarget,
  onImportAccessoryFiles,
  onImportFromAnotherAddon,
  onUpdateMesh,
  onDeleteMesh,
  onUpdateAttachment,
  onAutoAlignAttachment,
  onPlaceAttachmentAtSlot,
  onFlipAttachmentYaw,
  onPromoteAttachmentToBodygroup,
  onRemoveAttachment,
  onAddMaterialSlot,
  onDuplicateMaterialSlot,
  onDeleteMaterialSlot,
  onUpdateMaterial,
  onUploadMaterialTexture,
  onUploadMaterialAuxMap,
  onAutoMatchMaterials,
  onAutoMatchTexturesFromFiles,
  onFixQcIssue,
  onOpenMaterialEditor,
  onCreateMaterialForAttachment,
}) => {
  const gearFileRef = useRef<HTMLInputElement>(null);
  const replaceMeshFileRef = useRef<HTMLInputElement>(null);
  const mergeAddonFileRef = useRef<HTMLInputElement>(null);
  const texFileRef = useRef<HTMLInputElement>(null);
  const batchTexFileRef = useRef<HTMLInputElement>(null);
  const auxMapFileRef = useRef<HTMLInputElement>(null);
  const [pendingAuxKind, setPendingAuxKind] = useState<'bumpmap' | 'phong' | 'selfillum' | 'detail'>('bumpmap');

  const [pendingReplaceMeshId, setPendingReplaceMeshId] = useState<string | null>(null);
  const [selectedMatId, setSelectedMatId] = useState<string>(materials[0]?.id ?? '');
  const [matFilter, setMatFilter] = useState<'all' | 'face' | 'outfit'>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (focusedMaterialId && materials.some((m) => m.id === focusedMaterialId)) {
      setSelectedMatId(focusedMaterialId);
      setMatFilter('all');
    }
  }, [focusedMaterialId, materials]);

  useEffect(() => {
    if (!materials.some((m) => m.id === selectedMatId)) {
      setSelectedMatId(materials[0]?.id ?? '');
    }
  }, [materials, selectedMatId]);

  const selectedMesh =
    selection?.kind === 'mesh' && model
      ? (model.meshes.find((m) => m.id === selection.id) ?? null)
      : null;

  const selectedAttachment =
    selection?.kind === 'attachment'
      ? (attachments.find((a) => a.id === selection.id) ?? null)
      : null;

  const filteredMaterials = materials.filter((m) => {
    if (matFilter === 'face') return m.categoryTag === 'face' || m.categoryTag === 'hair';
    if (matFilter === 'outfit') return m.categoryTag === 'outfit' || m.categoryTag === 'general' || !m.categoryTag;
    return true;
  });

  const activeMaterial =
    materials.find((m) => m.id === selectedMatId) ?? filteredMaterials[0] ?? materials[0] ?? null;

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const qcPreview = useMemo(
    () => (model ? generateQC(exportConfig, attachments, model) : '// Model yüklendiğinde QC burada oluşur.'),
    [exportConfig, attachments, model]
  );

  const qcIssues = useMemo(
    () => validateModelForQC(model, exportConfig, materials, attachments),
    [model, exportConfig, materials, attachments]
  );

  const handleDownloadSingleVMT = (mat: MaterialSlot) => {
    const ns = exportConfig.modelNamespace.replace(/^models\//, '');
    const vmtText = generateVMT(mat, ns);
    triggerBlobDownload(
      new Blob([vmtText], { type: 'text/plain;charset=utf-8' }),
      `${mat.name.replace(/\.vmt$/i, '')}.vmt`
    );
  };

  const handleDownloadSingleVTF = async (mat: MaterialSlot) => {
    if (!mat.previewDataUrl && !mat.paintLayerDataUrl && !mat.decals?.length) return;
    const encoded = await encodeMaterialToVTF(mat);
    const copy = new Uint8Array(encoded.buffer.length);
    copy.set(encoded.buffer);
    triggerBlobDownload(
      new Blob([copy.buffer], { type: 'application/octet-stream' }),
      `${mat.name.replace(/\.vmt$/i, '')}.vtf`
    );
  };

  const handleDownloadSinglePNG = async (mat: MaterialSlot) => {
    if (!mat.previewDataUrl && !mat.paintLayerDataUrl && !mat.decals?.length) return;
    const encoded =
      mat.previewDataUrl && !mat.paintLayerDataUrl && !mat.decals?.length
        ? await encodeImageToVTF(mat.previewDataUrl, mat.color2, mat.tintIntensity, {
            tintHex: mat.color2,
            tintStrength: mat.tintIntensity,
            brightness: mat.brightness,
            contrast: mat.contrast,
            saturation: mat.saturation,
          })
        : await encodeMaterialToVTF(mat);
    const a = document.createElement('a');
    a.href = encoded.previewDataUrl;
    a.download = `${mat.name.replace(/\.vmt$/i, '')}.png`;
    a.click();
  };

  const handleExportSingleMesh = async (
    mesh: ParsedSourceMesh,
    fmt: 'glb' | 'obj' | 'smd' | 'zip'
  ) => {
    if (!model) return;
    const slug = slugifySourceName(mesh.bodypartName || mesh.name);
    const matIdx =
      model.skinFamilies[model.activeSkinIndex]?.textureIndices?.[mesh.materialIndex] ??
      mesh.materialIndex;
    const slot = materials[matIdx] ?? materials[0];

    if (fmt === 'glb') {
      const blob = await exportMeshesToGLBBlob([mesh], materials, model);
      triggerBlobDownload(blob, `${slug}.glb`);
    } else if (fmt === 'obj') {
      const obj = exportMeshesToOBJString([mesh]);
      triggerBlobDownload(new Blob([obj], { type: 'text/plain;charset=utf-8' }), `${slug}.obj`);
    } else if (fmt === 'smd') {
      const smd = generateMeshSubsetSMD(model, [mesh], slot?.name || 'body');
      triggerBlobDownload(new Blob([smd], { type: 'text/plain;charset=utf-8' }), `${slug}.smd`);
    } else {
      const ns = exportConfig.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
      const { blob, fileName } = await exportSingleMeshPackageZip(mesh, model, materials, ns);
      triggerBlobDownload(blob, fileName);
    }
  };

  const handleExportSingleAttachment = async (
    item: AttachmentItem,
    fmt: 'glb' | 'obj' | 'smd' | 'zip'
  ) => {
    const bones = model?.bones ?? [];
    const slot = item.materialId ? materials.find((m) => m.id === item.materialId) : undefined;
    const slug = slugifySourceName(item.name);

    if (fmt === 'glb') {
      const blob = await exportAttachmentToGLBBlob(item, bones, slot);
      triggerBlobDownload(blob, `${slug}.glb`);
    } else if (fmt === 'obj') {
      const obj = exportAttachmentToOBJString(item, bones);
      triggerBlobDownload(new Blob([obj], { type: 'text/plain;charset=utf-8' }), `${slug}.obj`);
    } else if (fmt === 'smd') {
      const geo = buildGeometryFromCustomMesh(item.customMeshData);
      const smd = generateAttachmentSMD(item, bones, geo, slot?.name || 'body');
      geo.dispose();
      triggerBlobDownload(new Blob([smd], { type: 'text/plain;charset=utf-8' }), `${slug}.smd`);
    } else {
      const ns = exportConfig.modelNamespace.replace(/^models\//, '').replace(/\/+$/, '');
      const { blob, fileName } = await exportSingleAttachmentPackageZip(item, bones, materials, ns);
      triggerBlobDownload(blob, fileName);
    }
  };

  return (
    <aside className="flex h-full w-96 shrink-0 flex-col border-l border-[#26262E] bg-[#0D0D10]">
      {activeTab === 'parts' && (
        <div className="flex flex-1 flex-col overflow-y-auto p-4 space-y-5">
          {/* Upload / Merge Actions */}
          <div className="space-y-2">
            <h2 className="font-display text-sm font-semibold text-[#F3EFE6]">
              Parça, Kıyafet & Ürün Yönetimi
            </h2>

            <input
              ref={gearFileRef}
              type="file"
              multiple
              accept=".glb,.gltf,.obj,.fbx,.dae,.smd,.mtl,.vtf,.vmt,.png,.jpg,.jpeg,.webp,.tga"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onImportAccessoryFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <input
              ref={replaceMeshFileRef}
              type="file"
              multiple
              accept=".glb,.gltf,.obj,.fbx,.dae,.smd,.mtl,.vtf,.vmt,.png,.jpg,.jpeg,.webp,.tga"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0 && pendingReplaceMeshId) {
                  onImportAccessoryFiles(e.target.files, pendingReplaceMeshId);
                  setPendingReplaceMeshId(null);
                  e.target.value = '';
                }
              }}
            />
            <input
              ref={mergeAddonFileRef}
              type="file"
              multiple
              accept=".mdl,.vvd,.vtx,.vtf,.vmt,.fbx,.glb,.gltf,.obj,.dae,.smd,.mtl,.png,.jpg,.jpeg,.webp,.tga,.zip"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onImportFromAnotherAddon(e.target.files);
                  e.target.value = '';
                }
              }}
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => gearFileRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#26262E] bg-[#141418] px-2.5 py-2 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/50 hover:bg-[#1C1C22] whitespace-nowrap"
                title="Tek parça veya dokularıyla birlikte (.obj + .mtl + .png) yükle"
              >
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span>Parça / Ürün Ekle</span>
              </button>
              <button
                type="button"
                onClick={() => mergeAddonFileRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#26262E] bg-[#141418] px-2.5 py-2 text-[11px] font-medium text-[#DFD9CC] transition-colors hover:border-[#F3EFE6]/50 hover:bg-[#1C1C22] whitespace-nowrap"
                title="Başka bir MDL, SMD, FBX, GLB, OBJ veya ZIP paketinden kıyafet/saç/parça çek"
              >
                <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                <span>Model / ZIP’ten Çek</span>
              </button>
            </div>
          </div>

          {/* Loaded Model Meshes */}
          {model && (
            <div className="space-y-2 border-t border-[#26262E] pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xs font-semibold text-[#F3EFE6] truncate">
                  Model Parçaları ({model.meshes.length})
                </h3>
                <button
                  type="button"
                  onClick={onAutoMatchMaterials}
                  className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2 py-0.5 text-[10px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50 whitespace-nowrap"
                  title="Eksik materyal/doku bağlantılarını isimlere göre otomatik ata"
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>Oto Materyal Ata</span>
                </button>
              </div>

              {model.meshes.length === 0 ? (
                <p className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 text-xs text-[#787772]">
                  Modelde görüntülenecek parça yok. Yukarıdan yeni parça veya başka bir .mdl’den kıyafet/yüz aktarabilirsin.
                </p>
              ) : (
                <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
                  {model.meshes.map((m) => {
                    const isSel = selection?.kind === 'mesh' && selection.id === m.id;
                    const matName = materials[m.materialIndex]?.name ?? model.textureNames[m.materialIndex] ?? 'varsayılan';
                    const isHidden = m.visible === false;
                    return (
                      <div
                        key={m.id}
                        onClick={() => onSelectTarget({ kind: 'mesh', id: m.id })}
                        className={`flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 transition-colors ${
                          isSel
                            ? 'border-[#F3EFE6] bg-[#1C1C22]'
                            : 'border-[#26262E] bg-[#141418] hover:border-[#3A3A46]'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className={`truncate text-xs font-medium ${isHidden ? 'text-[#787772] line-through' : 'text-[#F3EFE6]'}`}>
                            {m.bodypartName}
                          </div>
                          <div className="truncate font-mono text-[10px] text-[#9A9890]">
                            {matName} · {Math.floor(m.indices.length / 3).toLocaleString('tr-TR')} üçgen
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPendingReplaceMeshId(m.id);
                              replaceMeshFileRef.current?.click();
                            }}
                            className="rounded p-1 text-[#9A9890] hover:text-[#F3EFE6]"
                            title="Bu parçayı yeni GLB/OBJ/SMD ile değiştir"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateMesh(m.id, { visible: isHidden });
                            }}
                            className="rounded p-1 text-[#9A9890] hover:text-[#F3EFE6]"
                            title={isHidden ? 'Göster' : 'Gizle'}
                          >
                            {isHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5 text-[#F3EFE6]" />}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteMesh(m.id);
                            }}
                            className="rounded p-1 text-[#9A9890] hover:text-rose-400"
                            title="Parçayı kalıcı sil"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Selected Base Mesh Transform & Material Editor */}
          {selectedMesh && (
            <div className="space-y-3 border-t border-[#26262E] pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xs font-semibold text-[#F3EFE6] truncate">
                  Düzenle: {selectedMesh.bodypartName}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateMesh(selectedMesh.id, {
                      transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
                    })
                  }
                  className="flex shrink-0 items-center gap-1 text-[11px] text-[#9A9890] hover:text-[#F3EFE6]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Sıfırla</span>
                </button>
              </div>

              <div>
                <label className="block text-[11px] text-[#9A9890]">Atanan Materyal (.VMT)</label>
                <div className="mt-1 flex items-center gap-1.5">
                  <select
                    value={selectedMesh.materialIndex}
                    onChange={(e) =>
                      onUpdateMesh(selectedMesh.id, {
                        materialIndex: parseInt(e.target.value, 10),
                      })
                    }
                    className="min-w-0 flex-1 rounded-md border border-[#26262E] bg-[#08080A] px-2.5 py-1.5 font-mono text-[11px] text-[#DFD9CC] focus:border-[#F3EFE6]/60 focus:outline-none"
                  >
                    {materials.map((mat, idx) => (
                      <option key={mat.id} value={idx}>
                        #{idx}: {mat.name}
                      </option>
                    ))}
                  </select>
                  {materials[selectedMesh.materialIndex] && (
                    <button
                      type="button"
                      onClick={() => onOpenMaterialEditor(materials[selectedMesh.materialIndex].id)}
                      className="flex shrink-0 items-center gap-1 rounded-md border border-[#F3EFE6]/30 bg-[#1C1C22] px-2.5 py-1.5 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60 whitespace-nowrap"
                    >
                      <Palette className="h-3 w-3" />
                      <span>Düzenle</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-[#9A9890]">Konum (m)</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => {
                    const pos = selectedMesh.transform?.position ?? [0, 0, 0];
                    return (
                      <div key={axis} className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1">
                        <span className="text-[10px] text-[#787772]">{axis}</span>
                        <input
                          type="number"
                          step={0.005}
                          value={pos[idx]}
                          onChange={(e) => {
                            const nextPos = [...pos] as [number, number, number];
                            nextPos[idx] = parseFloat(e.target.value) || 0;
                            onUpdateMesh(selectedMesh.id, {
                              transform: {
                                position: nextPos,
                                rotation: selectedMesh.transform?.rotation ?? [0, 0, 0],
                                scale: selectedMesh.transform?.scale ?? [1, 1, 1],
                              },
                            });
                          }}
                          className="w-full bg-transparent font-mono text-xs text-[#F3EFE6] focus:outline-none tabular-nums"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#9A9890]">Döndürme (Derece)</span>
                  <div className="flex items-center gap-1">
                    {([-90, 90, 180] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => {
                          const rot = selectedMesh.transform?.rotation ?? [0, 0, 0];
                          onUpdateMesh(selectedMesh.id, {
                            transform: {
                              position: selectedMesh.transform?.position ?? [0, 0, 0],
                              rotation: [rot[0], Number(((rot[1] + deg) % 360).toFixed(1)), rot[2]],
                              scale: selectedMesh.transform?.scale ?? [1, 1, 1],
                            },
                          });
                        }}
                        className="rounded border border-[#26262E] bg-[#141418] px-1.5 py-0.5 font-mono text-[10px] text-[#C8C3B8] hover:border-[#F3EFE6]/50 hover:text-[#F3EFE6]"
                      >
                        {deg > 0 ? `+${deg}°` : `${deg}°`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['RX', 'RY', 'RZ'] as const).map((axis, idx) => {
                    const rot = selectedMesh.transform?.rotation ?? [0, 0, 0];
                    return (
                      <div key={axis} className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1">
                        <span className="text-[10px] text-[#787772]">{axis}</span>
                        <input
                          type="number"
                          step={2}
                          value={rot[idx]}
                          onChange={(e) => {
                            const nextRot = [...rot] as [number, number, number];
                            nextRot[idx] = parseFloat(e.target.value) || 0;
                            onUpdateMesh(selectedMesh.id, {
                              transform: {
                                position: selectedMesh.transform?.position ?? [0, 0, 0],
                                rotation: nextRot,
                                scale: selectedMesh.transform?.scale ?? [1, 1, 1],
                              },
                            });
                          }}
                          className="w-full bg-transparent font-mono text-xs text-[#F3EFE6] focus:outline-none tabular-nums"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-[#9A9890]">Boyutlandırma / Ölçek</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['SX', 'SY', 'SZ'] as const).map((axis, idx) => {
                    const scl = selectedMesh.transform?.scale ?? [1, 1, 1];
                    return (
                      <div key={axis} className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1">
                        <span className="text-[10px] text-[#787772]">{axis}</span>
                        <input
                          type="number"
                          step={0.02}
                          min={0.1}
                          max={4}
                          value={scl[idx]}
                          onChange={(e) => {
                            const nextScl = [...scl] as [number, number, number];
                            nextScl[idx] = Math.max(0.05, parseFloat(e.target.value) || 1);
                            onUpdateMesh(selectedMesh.id, {
                              transform: {
                                position: selectedMesh.transform?.position ?? [0, 0, 0],
                                rotation: selectedMesh.transform?.rotation ?? [0, 0, 0],
                                scale: nextScl,
                              },
                            });
                          }}
                          className="w-full bg-transparent font-mono text-xs text-[#F3EFE6] focus:outline-none tabular-nums"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Clipping Solver, Inflate & 3D Triangle/Sculpt Brush */}
              <div className="space-y-2.5 rounded-lg border border-[#26262E] bg-[#08080A] p-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#DFD9CC]">Çakışma & Yüzey Şişirme</span>
                  <span className="font-mono text-[#F3EFE6]">
                    {((selectedMesh.inflateOffset ?? 0) * 1000).toFixed(1)} mm
                  </span>
                </div>
                <input
                  type="range"
                  min={-0.006}
                  max={0.015}
                  step={0.0005}
                  value={selectedMesh.inflateOffset ?? 0}
                  onChange={(e) =>
                    onUpdateMesh(selectedMesh.id, { inflateOffset: parseFloat(e.target.value) })
                  }
                  className="w-full"
                />

                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="text-[#9A9890]">
                    Gizlenen üçgen:{' '}
                    <strong className="font-mono text-[#F3EFE6]">
                      {selectedMesh.hiddenTriangles?.length ?? 0}
                    </strong>
                  </span>
                  <div className="flex items-center gap-1">
                    {canUndoMeshMask && (
                      <button
                        type="button"
                        onClick={onUndoMeshMask}
                        className="rounded border border-[#26262E] bg-[#141418] px-1.5 py-0.5 text-[10px] text-[#C8C3B8] hover:text-[#F3EFE6]"
                      >
                        Geri Al
                      </button>
                    )}
                    {((selectedMesh.hiddenTriangles?.length ?? 0) > 0 ||
                      Boolean(selectedMesh.vertexOffsets)) && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateMesh(selectedMesh.id, {
                            hiddenTriangles: [],
                            vertexOffsets: undefined,
                            inflateOffset: 0,
                          })
                        }
                        className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300 hover:bg-emerald-500/20"
                      >
                        Tümünü Göster
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeToolMode(toolMode === 'erase_tri' ? 'gizmo' : 'erase_tri')
                    }
                    className={`flex items-center justify-center gap-1 rounded px-2 py-1.5 text-[10px] font-semibold transition-colors ${
                      toolMode === 'erase_tri'
                        ? 'bg-rose-500 text-white'
                        : 'border border-[#26262E] bg-[#141418] text-[#C8C3B8] hover:border-rose-500/50'
                    }`}
                  >
                    <Eraser className="h-3 w-3" />
                    <span>3D Üçgen Silgi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeToolMode(toolMode === 'sculpt_inflate' ? 'gizmo' : 'sculpt_inflate')
                    }
                    className={`flex items-center justify-center gap-1 rounded px-2 py-1.5 text-[10px] font-semibold transition-colors ${
                      toolMode === 'sculpt_inflate'
                        ? 'bg-[#F3EFE6] text-[#08080A]'
                        : 'border border-[#26262E] bg-[#141418] text-[#C8C3B8] hover:border-[#F3EFE6]/50'
                    }`}
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Bölgesel Şişir</span>
                  </button>
                </div>

                {(toolMode === 'erase_tri' || toolMode === 'sculpt_inflate') && (
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#9A9890]">
                    <span>Fırça Çapı: {(brushSettings.meshBrushRadius * 100).toFixed(1)} cm</span>
                    <input
                      type="range"
                      min={0.01}
                      max={0.12}
                      step={0.005}
                      value={brushSettings.meshBrushRadius}
                      onChange={(e) =>
                        onChangeBrush({ meshBrushRadius: parseFloat(e.target.value) })
                      }
                      className="w-28"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={onAutoHideCoveredBody}
                  className="w-full rounded border border-[#26262E] bg-[#141418] px-2.5 py-1.5 text-[10px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50"
                >
                  Alt Deriyi Kıyafete Göre Otomatik Gizle
                </button>
              </div>

              <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-2.5 space-y-1.5">
                <div className="text-[10px] font-semibold text-[#9A9890]">
                  Sadece Bu Parçayı Dışa Aktar (Tüm boyama & şekil düzenlemeleri dahil)
                </div>
                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={() => handleExportSingleMesh(selectedMesh, 'glb')}
                    className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#141418] py-1 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                  >
                    <Download className="h-3 w-3" />
                    <span>GLB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSingleMesh(selectedMesh, 'obj')}
                    className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#141418] py-1 text-[10px] font-semibold text-[#DFD9CC] hover:border-[#F3EFE6]/60"
                  >
                    <Download className="h-3 w-3" />
                    <span>OBJ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSingleMesh(selectedMesh, 'smd')}
                    className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#141418] py-1 text-[10px] font-semibold text-[#DFD9CC] hover:border-[#F3EFE6]/60"
                  >
                    <Download className="h-3 w-3" />
                    <span>SMD</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportSingleMesh(selectedMesh, 'zip')}
                    className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#1C1C22] py-1 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                    title="Parça SMD + VMT + VTF/PNG paket olarak indir"
                  >
                    <Download className="h-3 w-3" />
                    <span>ZIP</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingReplaceMeshId(selectedMesh.id);
                    replaceMeshFileRef.current?.click();
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-md border border-[#26262E] bg-[#141418] px-2.5 py-1.5 text-[11px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Parçayı Değiştir</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteMesh(selectedMesh.id)}
                  className="flex items-center justify-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Parçayı Sil</span>
                </button>
              </div>
            </div>
          )}

          {/* Added / Imported Attachments List */}
          <div className="space-y-2 border-t border-[#26262E] pt-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xs font-semibold text-[#F3EFE6]">
                Eklenen Parça & Aksesuarlar
              </h3>
              <span className="text-[11px] text-[#9A9890] tabular-nums">{attachments.length}</span>
            </div>

            {attachments.length === 0 ? (
              <p className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 text-xs text-[#787772]">
                Yukarıdan kendi .glb, .obj, .smd dosyanı yükle veya başka bir .mdl’den kıyafet/yüz aktar; otomatik yerleştirilsin ve gizmo ile ayarla.
              </p>
            ) : (
              <div className="space-y-1.5">
                {attachments.map((item) => {
                  const isSel = selection?.kind === 'attachment' && selection.id === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => onSelectTarget({ kind: 'attachment', id: item.id })}
                      className={`flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 transition-colors ${
                        isSel
                          ? 'border-[#F3EFE6] bg-[#1C1C22]'
                          : 'border-[#26262E] bg-[#141418] hover:border-[#3A3A46]'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-xs font-medium text-[#F3EFE6]">
                          {item.name}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[#9A9890]">
                          {item.targetBoneName.replace('ValveBiped.Bip01_', '')} ·{' '}
                          {item.targetBodygroupName || item.qcMode}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateAttachment(item.id, { visible: !item.visible });
                          }}
                          className="rounded p-1 text-[#9A9890] hover:text-[#F3EFE6]"
                        >
                          {item.visible ? (
                            <Eye className="h-3.5 w-3.5 text-[#F3EFE6]" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveAttachment(item.id);
                          }}
                          className="rounded p-1 text-[#9A9890] hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Attachment Auto-Align & Bone Controls */}
          {selectedAttachment && model && (
            <div className="space-y-3 border-t border-[#26262E] pt-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xs font-semibold text-[#F3EFE6] truncate pr-2">
                  Hizalama: {selectedAttachment.name}
                </h3>
                <button
                  type="button"
                  onClick={() => onAutoAlignAttachment(selectedAttachment.id)}
                  className="flex shrink-0 items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[10px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Oto Oturt</span>
                </button>
              </div>

              {selectedAttachment.autoAlignedNote && (
                <div className="rounded-md border border-[#26262E] bg-[#141418] px-2.5 py-1.5 text-[10px] text-[#DFD9CC]">
                  {selectedAttachment.autoAlignedNote}
                </div>
              )}

              <div>
                <div className="mb-1 text-[11px] text-[#9A9890]">Hızlı Bölgeye Oturt (İsme Bağlı Kalmadan)</div>
                <div className="grid grid-cols-3 gap-1">
                  {PLACEMENT_SLOTS.map(({ slot, label }) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => onPlaceAttachmentAtSlot(selectedAttachment.id, slot)}
                      className="rounded border border-[#26262E] bg-[#141418] px-1.5 py-1 text-[10px] font-medium text-[#DFD9CC] transition-colors hover:border-[#F3EFE6]/60 hover:text-[#F3EFE6] truncate"
                      title={`${label} bölgesine otomatik yerleştir`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[#9A9890]">Bağlı Kemik (Target Bone)</label>
                <div className="mt-1 flex gap-1.5">
                  <select
                    value={selectedAttachment.targetBoneName}
                    onChange={(e) =>
                      onUpdateAttachment(selectedAttachment.id, { targetBoneName: e.target.value })
                    }
                    className="w-full rounded-md border border-[#26262E] bg-[#08080A] px-2.5 py-1.5 font-mono text-[11px] text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none"
                  >
                    {model.bones.map((b) => (
                      <option key={b.id} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  {selectedBoneName && selectedBoneName !== selectedAttachment.targetBoneName && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateAttachment(selectedAttachment.id, {
                          targetBoneName: selectedBoneName,
                          position: [0, 0, 0],
                        })
                      }
                      className="shrink-0 rounded-md border border-[#26262E] bg-[#141418] px-2 py-1 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60 whitespace-nowrap"
                    >
                      Seçiliye Yapıştır
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-[#9A9890]">Konum Kaydırma (m)</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
                    <div key={axis} className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1">
                      <span className="text-[10px] text-[#787772]">{axis}</span>
                      <input
                        type="number"
                        step={0.005}
                        value={selectedAttachment.position[idx]}
                        onChange={(e) => {
                          const next = [...selectedAttachment.position] as [number, number, number];
                          next[idx] = parseFloat(e.target.value) || 0;
                          onUpdateAttachment(selectedAttachment.id, { position: next });
                        }}
                        className="w-full bg-transparent font-mono text-xs text-[#F3EFE6] focus:outline-none tabular-nums"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#9A9890]">Döndürme (Derece)</span>
                  <div className="flex items-center gap-1">
                    {([-90, 90, 180] as const).map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => onFlipAttachmentYaw(selectedAttachment.id, deg)}
                        className="rounded border border-[#26262E] bg-[#141418] px-1.5 py-0.5 font-mono text-[10px] text-[#C8C3B8] hover:border-[#F3EFE6]/50 hover:text-[#F3EFE6]"
                        title="Dünya yukarı ekseni etrafında döndür"
                      >
                        {deg === 180 ? '180° Çevir' : deg > 0 ? `+${deg}°` : `${deg}°`}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['RX', 'RY', 'RZ'] as const).map((axis, idx) => (
                    <div key={axis} className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1">
                      <span className="text-[10px] text-[#787772]">{axis}</span>
                      <input
                        type="number"
                        step={2}
                        value={selectedAttachment.rotation[idx]}
                        onChange={(e) => {
                          const next = [...selectedAttachment.rotation] as [number, number, number];
                          next[idx] = parseFloat(e.target.value) || 0;
                          onUpdateAttachment(selectedAttachment.id, { rotation: next });
                        }}
                        className="w-full bg-transparent font-mono text-xs text-[#F3EFE6] focus:outline-none tabular-nums"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Ölçek (Eşit)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.05}
                    max={6}
                    value={selectedAttachment.scale[0]}
                    onChange={(e) => {
                      const v = Math.max(0.05, parseFloat(e.target.value) || 1);
                      onUpdateAttachment(selectedAttachment.id, { scale: [v, v, v] });
                    }}
                    className="mt-1 w-full rounded-md border border-[#26262E] bg-[#08080A] px-2.5 py-1.5 font-mono text-xs text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Materyal / Renk</label>
                  <div className="mt-1 flex items-center gap-1">
                    <select
                      value={selectedAttachment.materialId ?? ''}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, {
                          materialId: e.target.value || undefined,
                        })
                      }
                      className="min-w-0 flex-1 rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1.5 text-[11px] text-[#DFD9CC]"
                    >
                      <option value="">Düz Renk</option>
                      {materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    {selectedAttachment.materialId ? (
                      <button
                        type="button"
                        onClick={() => onOpenMaterialEditor(selectedAttachment.materialId!)}
                        className="shrink-0 rounded-md border border-[#F3EFE6]/30 bg-[#1C1C22] p-1.5 text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                        title="Atanan materyali düzenle"
                      >
                        <Palette className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onCreateMaterialForAttachment(selectedAttachment.id)}
                        className="shrink-0 rounded-md border border-[#26262E] bg-[#141418] p-1.5 text-[#DFD9CC] hover:border-[#F3EFE6]/60"
                        title="Bu parça için yeni VMT/VTF materyali oluştur"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {!selectedAttachment.materialId && (
                <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[#26262E] bg-[#08080A] p-2">
                  <div>
                    <label className="block text-[10px] text-[#9A9890]">Renk</label>
                    <input
                      type="color"
                      value={selectedAttachment.color}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, { color: e.target.value })
                      }
                      className="mt-1 h-6 w-full cursor-pointer rounded bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#9A9890]">
                      Matlık ({selectedAttachment.roughness.toFixed(1)})
                    </label>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={selectedAttachment.roughness}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, {
                          roughness: parseFloat(e.target.value),
                        })
                      }
                      className="mt-2 w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#9A9890]">
                      Metal ({selectedAttachment.metalness.toFixed(1)})
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={selectedAttachment.metalness}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, {
                          metalness: parseFloat(e.target.value),
                        })
                      }
                      className="mt-2 w-full"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-[11px] text-[#9A9890]">Bodygroup Grubu & QC Modu</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={selectedAttachment.qcMode}
                    onChange={(e) =>
                      onUpdateAttachment(selectedAttachment.id, {
                        qcMode: e.target.value as 'merge_smd' | 'bodygroup',
                      })
                    }
                    className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1.5 text-[11px] text-[#DFD9CC]"
                  >
                    <option value="bodygroup">$bodygroup (Seçilebilir)</option>
                    <option value="merge_smd">$model (Sabit Parça)</option>
                  </select>

                  {selectedAttachment.qcMode === 'bodygroup' && (
                    <input
                      type="text"
                      value={selectedAttachment.targetBodygroupName || 'Ekstra'}
                      onChange={(e) =>
                        onUpdateAttachment(selectedAttachment.id, {
                          targetBodygroupName: e.target.value,
                        })
                      }
                      placeholder="Grup adı (Şapka, Kıyafet...)"
                      className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1.5 text-[11px] text-[#F3EFE6]"
                    />
                  )}
                </div>

                {selectedAttachment.qcMode === 'bodygroup' && (
                  <button
                    type="button"
                    onClick={() => onPromoteAttachmentToBodygroup(selectedAttachment.id)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#F3EFE6]/30 bg-[#1C1C22] px-3 py-1.5 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/60 whitespace-nowrap"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>GMod Seçiciye Seçenek Olarak Ekle</span>
                  </button>
                )}

                <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-2 space-y-1.5">
                  <div className="text-[10px] font-semibold text-[#9A9890]">
                    Sadece Bu Ek Parçayı İndir
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    <button
                      type="button"
                      onClick={() => handleExportSingleAttachment(selectedAttachment, 'glb')}
                      className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#141418] py-1 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                    >
                      <Download className="h-3 w-3" />
                      <span>GLB</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSingleAttachment(selectedAttachment, 'obj')}
                      className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#141418] py-1 text-[10px] font-semibold text-[#DFD9CC] hover:border-[#F3EFE6]/60"
                    >
                      <Download className="h-3 w-3" />
                      <span>OBJ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSingleAttachment(selectedAttachment, 'smd')}
                      className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#141418] py-1 text-[10px] font-semibold text-[#DFD9CC] hover:border-[#F3EFE6]/60"
                    >
                      <Download className="h-3 w-3" />
                      <span>SMD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportSingleAttachment(selectedAttachment, 'zip')}
                      className="flex items-center justify-center gap-1 rounded border border-[#26262E] bg-[#1C1C22] py-1 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                    >
                      <Download className="h-3 w-3" />
                      <span>ZIP</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Materials & VMT/VTF Editor */}
      {activeTab === 'materials' && (
        <div className="flex flex-1 flex-col overflow-y-auto p-4 space-y-4">
          <input
            ref={batchTexFileRef}
            type="file"
            multiple
            accept=".vtf,.png,.jpg,.jpeg,.webp,.tga"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAutoMatchTexturesFromFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <div className="flex items-center justify-between gap-1.5">
            <h2 className="font-display text-sm font-semibold text-[#F3EFE6] truncate">
              Yüz & Kıyafet Materyalleri
            </h2>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => batchTexFileRef.current?.click()}
                className="flex items-center gap-1 rounded-md border border-[#26262E] bg-[#141418] px-2 py-1 text-[10px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50 whitespace-nowrap"
                title="Çoklu doku dosyası seçip isimlere göre otomatik yuvalara dağıt"
              >
                <Sparkles className="h-3 w-3" />
                <span>Oto Doku Ata</span>
              </button>
              <button
                type="button"
                onClick={onAddMaterialSlot}
                className="flex items-center gap-1 rounded-md border border-[#26262E] bg-[#141418] px-2 py-1 text-[10px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/50 whitespace-nowrap"
              >
                <Plus className="h-3 w-3" />
                <span>Yeni</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-md bg-[#08080A] p-1 text-[11px] border border-[#26262E]">
            {(
              [
                ['all', 'Tümü'],
                ['face', 'Yüz / Göz / Saç'],
                ['outfit', 'Kıyafet / Diğer'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMatFilter(k)}
                className={`rounded py-1 font-medium ${
                  matFilter === k ? 'bg-[#1C1C22] text-[#F3EFE6]' : 'text-[#9A9890] hover:text-[#DFD9CC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredMaterials.length === 0 ? (
            <p className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 text-xs text-[#787772]">
              Bu kategoride materyal yok. Bir addon/VMT/VTF yüklediğinde materyal yuvaları otomatik burada açılır.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {filteredMaterials.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMatId(m.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeMaterial?.id === m.id
                      ? 'border-[#F3EFE6] bg-[#1C1C22] text-[#F3EFE6]'
                      : 'border-[#26262E] bg-[#141418] text-[#C8C3B8] hover:text-[#F3EFE6]'
                  }`}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}

          {activeMaterial && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-lg border border-[#26262E] bg-[#08080A] p-3">
                <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md border border-[#26262E] bg-[#141418]">
                  {activeMaterial.previewDataUrl ? (
                    <>
                      <img
                        src={activeMaterial.previewDataUrl}
                        alt={activeMaterial.name}
                        className="h-full w-full object-cover"
                        style={{
                          filter: `brightness(${(1 + activeMaterial.brightness).toFixed(2)}) contrast(${activeMaterial.contrast.toFixed(2)}) saturate(${activeMaterial.saturation.toFixed(2)})`,
                        }}
                      />
                      {activeMaterial.tintIntensity > 0 && (
                        <div
                          className="pointer-events-none absolute inset-0 mix-blend-multiply"
                          style={{
                            backgroundColor: activeMaterial.color2,
                            opacity: Math.min(0.85, activeMaterial.tintIntensity),
                          }}
                        />
                      )}
                    </>
                  ) : (
                    <div
                      className="flex h-full w-full items-center justify-center text-[10px] text-[#DFD9CC]"
                      style={{ backgroundColor: activeMaterial.color2 }}
                    >
                      Düz Renk
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={activeMaterial.name}
                      onChange={(e) => onUpdateMaterial(activeMaterial.id, { name: e.target.value })}
                      className="min-w-0 flex-1 truncate rounded border border-transparent bg-transparent text-xs font-medium text-[#F3EFE6] focus:border-[#26262E] focus:bg-[#141418] focus:px-1.5 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onDuplicateMaterialSlot(activeMaterial.id)}
                      className="rounded p-1 text-[#9A9890] hover:bg-[#1C1C22] hover:text-[#F3EFE6]"
                      title="Materyali çoğalt"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    {materials.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteMaterialSlot(activeMaterial.id)}
                        className="rounded p-1 text-[#9A9890] hover:bg-[#1C1C22] hover:text-rose-400"
                        title="Materyali sil"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <div className="text-[11px] text-[#9A9890] tabular-nums">
                    {activeMaterial.sourceWidth ?? '-'}x{activeMaterial.sourceHeight ?? '-'} ·{' '}
                    {activeMaterial.sourceFormat ?? 'Henüz doku yüklenmedi'}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <input
                      ref={texFileRef}
                      type="file"
                      accept=".vtf,.png,.jpg,.jpeg,.webp,.tga"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          onUploadMaterialTexture(activeMaterial.id, file);
                          e.target.value = '';
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => texFileRef.current?.click()}
                      className="rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/50"
                    >
                      Doku Değiştir
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenMaterialEditor(activeMaterial.id);
                        onChangeTab('paint');
                      }}
                      className="flex items-center gap-1 rounded border border-[#F3EFE6]/30 bg-[#1C1C22] px-2 py-1 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60"
                    >
                      <Brush className="h-3 w-3" />
                      <span>Boya / Dövme</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadSingleVMT(activeMaterial)}
                      className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[11px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50"
                      title="Bu materyalin .vmt dosyasını indir"
                    >
                      <Download className="h-3 w-3" />
                      <span>VMT</span>
                    </button>
                    {(activeMaterial.previewDataUrl || activeMaterial.paintLayerDataUrl || activeMaterial.decals?.length) && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDownloadSingleVTF(activeMaterial)}
                          className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[11px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50"
                        >
                          <Download className="h-3 w-3" />
                          <span>VTF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSinglePNG(activeMaterial)}
                          className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2 py-1 text-[11px] font-medium text-emerald-300 hover:border-emerald-500/60"
                        >
                          <Download className="h-3 w-3" />
                          <span>PNG</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Ana Renk / $color2</label>
                  <div className="mt-1 flex items-center gap-2 rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1">
                    <input
                      type="color"
                      value={activeMaterial.color2}
                      onChange={(e) =>
                        onUpdateMaterial(activeMaterial.id, { color2: e.target.value })
                      }
                      className="h-5 w-7 cursor-pointer bg-transparent"
                    />
                    <span className="font-mono text-[11px] text-[#DFD9CC]">
                      {activeMaterial.color2}
                    </span>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">
                    VTF Boyama ({Math.round(activeMaterial.tintIntensity * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.05}
                    value={activeMaterial.tintIntensity}
                    onChange={(e) =>
                      onUpdateMaterial(activeMaterial.id, {
                        tintIntensity: parseFloat(e.target.value),
                      })
                    }
                    className="mt-2.5 w-full"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#DFD9CC]">
                    Yüz / Cilt & Doku Tonlama (VTF’ye İşlenir)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateMaterial(activeMaterial.id, {
                        color2: '#ffffff',
                        tintIntensity: 0,
                        brightness: 0,
                        contrast: 1,
                        saturation: 1,
                      })
                    }
                    className="flex items-center gap-1 text-[10px] text-[#9A9890] hover:text-[#F3EFE6]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Sıfırla</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] text-[#9A9890]">
                      Parlaklık ({activeMaterial.brightness >= 0 ? '+' : ''}
                      {Math.round(activeMaterial.brightness * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={-0.4}
                      max={0.4}
                      step={0.05}
                      value={activeMaterial.brightness}
                      onChange={(e) =>
                        onUpdateMaterial(activeMaterial.id, {
                          brightness: parseFloat(e.target.value),
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#9A9890]">
                      Kontrast ({activeMaterial.contrast.toFixed(2)})
                    </label>
                    <input
                      type="range"
                      min={0.6}
                      max={1.4}
                      step={0.05}
                      value={activeMaterial.contrast}
                      onChange={(e) =>
                        onUpdateMaterial(activeMaterial.id, {
                          contrast: parseFloat(e.target.value),
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#9A9890]">
                      Doygunluk ({activeMaterial.saturation.toFixed(2)})
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={1.8}
                      step={0.05}
                      value={activeMaterial.saturation}
                      onChange={(e) =>
                        onUpdateMaterial(activeMaterial.id, {
                          saturation: parseFloat(e.target.value),
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#9A9890]">
                    Pürüzlülük ({activeMaterial.roughness.toFixed(2)})
                  </label>
                  <input
                    type="range"
                    min={0.08}
                    max={1}
                    step={0.02}
                    value={activeMaterial.roughness}
                    onChange={(e) =>
                      onUpdateMaterial(activeMaterial.id, {
                        roughness: parseFloat(e.target.value),
                      })
                    }
                    className="mt-1.5 w-full"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">
                    Metaliklik ({activeMaterial.metalness.toFixed(2)})
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={activeMaterial.metalness}
                    onChange={(e) =>
                      onUpdateMaterial(activeMaterial.id, {
                        metalness: parseFloat(e.target.value),
                      })
                    }
                    className="mt-1.5 w-full"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">
                    $phongboost ({activeMaterial.phongBoost.toFixed(1)})
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={4}
                    step={0.1}
                    value={activeMaterial.phongBoost}
                    onChange={(e) =>
                      onUpdateMaterial(activeMaterial.id, {
                        phongBoost: parseFloat(e.target.value),
                      })
                    }
                    className="mt-1.5 w-full"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">
                    $phongexponent ({Math.round(activeMaterial.phongExponent)})
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={90}
                    step={1}
                    value={activeMaterial.phongExponent}
                    onChange={(e) =>
                      onUpdateMaterial(activeMaterial.id, {
                        phongExponent: parseFloat(e.target.value),
                      })
                    }
                    className="mt-1.5 w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['halflambert', '$halflambert'],
                    ['phong', '$phong'],
                    ['basemapAlphaPhongMask', '$basemapalphaphongmask'],
                    ['phongAlbedoTint', '$phongalbedotint'],
                    ['blendTintByBaseAlpha', '$blendtintbybasealpha'],
                    ['rimlight', '$rimlight'],
                    ['envmap', '$envmap'],
                    ['selfillum', '$selfillum'],
                    ['nocull', '$nocull'],
                    ['alphatest', '$alphatest'],
                    ['translucent', '$translucent'],
                    ['additive', '$additive'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center justify-between rounded-md border border-[#26262E] bg-[#141418] px-2 py-1.5 text-xs text-[#DFD9CC]"
                  >
                    <span className="truncate font-mono text-[10px] pr-1">{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(activeMaterial[key])}
                      onChange={(e) =>
                        onUpdateMaterial(activeMaterial.id, { [key]: e.target.checked })
                      }
                      className="accent-[#F3EFE6] shrink-0"
                    />
                  </label>
                ))}
              </div>

              {/* Advanced Maps */}
              <div className="space-y-2 rounded-lg border border-[#26262E] bg-[#08080A] p-2.5">
                <input
                  ref={auxMapFileRef}
                  type="file"
                  accept=".vtf,.png,.jpg,.jpeg,.webp,.tga"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onUploadMaterialAuxMap(activeMaterial.id, pendingAuxKind, file);
                      e.target.value = '';
                    }
                  }}
                />
                <div className="text-[11px] font-semibold text-[#DFD9CC]">
                  Ekstra VMT Haritaları (Normal / Maske / Detay)
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                  {(
                    [
                      ['bumpmap', '$bumpmap (Normal)', Boolean(activeMaterial.bumpmapDataUrl || activeMaterial.bumpmap)],
                      ['phong', '$phongexponenttex', Boolean(activeMaterial.phongMaskDataUrl)],
                      ['selfillum', '$selfillummask', Boolean(activeMaterial.selfIllumDataUrl)],
                      ['detail', '$detail (Kumaş/Deri)', Boolean(activeMaterial.detailDataUrl)],
                    ] as const
                  ).map(([kind, label, hasMap]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        setPendingAuxKind(kind);
                        auxMapFileRef.current?.click();
                      }}
                      className={`flex items-center justify-between rounded border px-2 py-1.5 text-left ${
                        hasMap
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                          : 'border-[#26262E] bg-[#141418] text-[#C8C3B8] hover:border-[#F3EFE6]/50'
                      }`}
                    >
                      <span className="truncate">{label}</span>
                      <Upload className="h-3 w-3 shrink-0 ml-1" />
                    </button>
                  ))}
                </div>
                {(activeMaterial.detailDataUrl || activeMaterial.detailTexture) && (
                  <label className="flex items-center justify-between gap-2 pt-1 text-[10px] text-[#9A9890]">
                    <span>$detailscale ({(activeMaterial.detailScale ?? 4).toFixed(1)})</span>
                    <input
                      type="range"
                      min={1}
                      max={16}
                      step={0.5}
                      value={activeMaterial.detailScale ?? 4}
                      onChange={(e) =>
                        onUpdateMaterial(activeMaterial.id, {
                          detailScale: parseFloat(e.target.value),
                        })
                      }
                      className="w-32"
                    />
                  </label>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#9A9890]">Canlı .vmt Çıktısı</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'vmt',
                        generateVMT(
                          activeMaterial,
                          exportConfig.modelNamespace.replace(/^models\//, '')
                        )
                      )
                    }
                    className="flex items-center gap-1 text-[11px] text-[#F3EFE6] hover:text-[#DFD9CC]"
                  >
                    {copiedKey === 'vmt' ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedKey === 'vmt' ? 'Kopyalandı' : 'Kopyala'}</span>
                  </button>
                </div>
                <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-[#26262E] bg-[#08080A] p-3 font-mono text-[11px] leading-relaxed text-[#DFD9CC]">
                  {generateVMT(
                    activeMaterial,
                    exportConfig.modelNamespace.replace(/^models\//, '')
                  )}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2D & 3D Texture Paint / Tattoo Studio */}
      {activeTab === 'paint' && (
        <div className="flex flex-1 flex-col overflow-y-auto p-4">
          <TexturePaintStudio
            model={model}
            materials={materials}
            activeMaterialId={activeMaterial?.id ?? ''}
            onSelectMaterial={(id) => {
              setSelectedMatId(id);
              onOpenMaterialEditor(id);
            }}
            brushSettings={brushSettings}
            onChangeBrush={onChangeBrush}
            toolMode={toolMode}
            onChangeToolMode={onChangeToolMode}
            activeStampDataUrl={activeStampDataUrl}
            activeStampName={activeStampName}
            onSelectStampAsset={onSelectStampAsset}
            onCommitPaintCanvas={onCommitPaintCanvas}
            onUndoPaint={onUndoPaint}
            onAddDecal={onAddDecal}
            onUpdateDecal={onUpdateDecal}
            onRemoveDecal={onRemoveDecal}
            canUndoPaint={canUndoPaint}
          />
        </div>
      )}

      {/* Rigging & QC Studio */}
      {activeTab === 'rig_qc' && (
        <div className="flex flex-1 flex-col overflow-y-auto p-4 space-y-4">
          <div className="space-y-2">
            <h2 className="font-display text-sm font-semibold text-[#F3EFE6]">
              İskelet (ValveBiped) & .QC Ayarları
            </h2>
            {qcIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Otomatik hata taraması temiz: İskelet, mesh ve materyaller uyumlu.</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {qcIssues.map((iss, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
                      iss.level === 'error'
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{iss.message}</span>
                    </div>
                    {iss.fixAction && iss.fixLabel && (
                      <button
                        type="button"
                        onClick={() => onFixQcIssue(iss.fixAction!)}
                        className="flex shrink-0 items-center gap-1 rounded border border-[#F3EFE6]/30 bg-[#1C1C22] px-2 py-1 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/60 whitespace-nowrap"
                      >
                        <Wrench className="h-3 w-3" />
                        <span>{iss.fixLabel}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 rounded-lg border border-[#26262E] bg-[#08080A] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-semibold text-[#F3EFE6]">
                <Bone className="h-3.5 w-3.5 text-[#DFD9CC]" />
                <span>İskelet Uyumluluğu</span>
              </span>
              <span className="font-mono text-[11px] text-[#9A9890]">
                {model?.bones.length ?? 0} kemik
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                disabled={!model || model.bones.length === 0}
                onClick={onOpenBoneMapper}
                className="flex items-center justify-center gap-1.5 rounded-md border border-[#F3EFE6]/30 bg-[#1C1C22] px-3 py-2 text-xs font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60 disabled:opacity-40"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>ValveBiped Kemik Eşleştirme Sihirbazı</span>
              </button>
              {model && model.bones.length === 0 && (
                <button
                  type="button"
                  onClick={onAttachValveBipedSkeleton}
                  className="flex items-center justify-center gap-1.5 rounded-md border border-[#26262E] bg-[#141418] px-3 py-2 text-xs font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Standart ValveBiped İskeleti Ekle</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-[#26262E] bg-[#08080A] p-3">
            <div className="text-xs font-semibold text-[#F3EFE6]">GMod PlayerModel QC Parametreleri</div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[10px] text-[#9A9890]">Animasyon İskeleti</label>
                <select
                  value={exportConfig.qcAnimPreset ?? 'male'}
                  onChange={(e) =>
                    onUpdateExportConfig({
                      qcAnimPreset: e.target.value as 'male' | 'female' | 'citizen',
                    })
                  }
                  className="mt-1 w-full rounded border border-[#26262E] bg-[#141418] px-2 py-1.5 text-xs text-[#F3EFE6]"
                >
                  <option value="male">Erkek (m_anm.mdl)</option>
                  <option value="female">Kadın (f_anm.mdl)</option>
                  <option value="citizen">Citizen (m_anm + shared)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-[#9A9890]">$surfaceprop</label>
                <select
                  value={exportConfig.qcSurfaceProp ?? 'flesh'}
                  onChange={(e) => onUpdateExportConfig({ qcSurfaceProp: e.target.value })}
                  className="mt-1 w-full rounded border border-[#26262E] bg-[#141418] px-2 py-1.5 text-xs text-[#F3EFE6]"
                >
                  <option value="flesh">flesh (Standart)</option>
                  <option value="armorflesh">armorflesh (Zırhlı)</option>
                  <option value="metal">metal (Robot/Zırh)</option>
                  <option value="cloth">cloth (Kumaş)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="flex justify-between text-[10px] text-[#9A9890]">
                <span>$scale (Model Boyu)</span>
                <span className="font-mono text-[#F3EFE6]">
                  {exportConfig.hogwartsModelScale.toFixed(2)}x
                </span>
              </label>
              <input
                type="range"
                min={0.65}
                max={1.35}
                step={0.01}
                value={exportConfig.hogwartsModelScale}
                onChange={(e) =>
                  onUpdateExportConfig({ hogwartsModelScale: parseFloat(e.target.value) })
                }
                className="mt-1 w-full"
              />
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="flex cursor-pointer items-center justify-between rounded border border-[#26262E] bg-[#141418] px-2.5 py-1.5">
                <span className="font-mono text-[11px] text-[#DFD9CC]">$attachment "eyes"</span>
                <input
                  type="checkbox"
                  checked={Boolean(exportConfig.qcIncludeEyeAttachments)}
                  onChange={(e) =>
                    onUpdateExportConfig({ qcIncludeEyeAttachments: e.target.checked })
                  }
                  className="accent-[#F3EFE6]"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between rounded border border-[#26262E] bg-[#141418] px-2.5 py-1.5">
                <span className="font-mono text-[11px] text-[#DFD9CC]">$attachment "anim_attachment_RH/LH"</span>
                <input
                  type="checkbox"
                  checked={Boolean(exportConfig.qcIncludeHandAttachments)}
                  onChange={(e) =>
                    onUpdateExportConfig({ qcIncludeHandAttachments: e.target.checked })
                  }
                  className="accent-[#F3EFE6]"
                />
              </label>
            </div>

            <div>
              <label className="block text-[10px] text-[#9A9890]">
                Ekstra .QC Satırları ($jigglebone / $poseparameter vb.)
              </label>
              <textarea
                rows={3}
                value={exportConfig.qcCustomLines ?? ''}
                onChange={(e) => onUpdateExportConfig({ qcCustomLines: e.target.value })}
                placeholder='$jigglebone "cape" { ... }'
                className="mt-1 w-full rounded border border-[#26262E] bg-[#141418] p-2 font-mono text-[11px] text-[#F3EFE6] outline-none focus:border-[#F3EFE6]/60"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#9A9890]">Canlı .QC Çıktısı</span>
              <button
                type="button"
                onClick={() => copyText('qc', qcPreview)}
                className="flex items-center gap-1 text-[11px] text-[#F3EFE6] hover:text-[#DFD9CC]"
              >
                {copiedKey === 'qc' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copiedKey === 'qc' ? 'Kopyalandı' : 'Kopyala'}</span>
              </button>
            </div>
            <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg border border-[#26262E] bg-[#08080A] p-3 font-mono text-[11px] leading-relaxed text-[#DFD9CC]">
              {qcPreview}
            </pre>
          </div>
        </div>
      )}

      {/* GPU Render Studio & Source Optimizer */}
      {activeTab === 'render' && (
        <div className="flex flex-1 flex-col overflow-y-auto p-4">
          <RenderStudioPanel
            model={model}
            materials={materials}
            modelName={exportConfig.modelId || model?.modelName || 'playermodel'}
            gpuInfo={gpuInfo}
            settings={studioSettings}
            onUpdateSettings={onUpdateStudioSettings}
            onCaptureGpuRender={onCaptureGpuRender}
            onCaptureContactSheet={onCaptureContactSheet}
            onOptimizeTextures={onOptimizeTextures}
            onPurgeHiddenMeshes={onPurgeHiddenMeshes}
          />
        </div>
      )}
    </aside>
  );
};
