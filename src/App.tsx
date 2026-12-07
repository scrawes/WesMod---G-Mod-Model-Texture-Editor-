import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Bone,
  Brush,
  Camera,
  ChevronDown,
  ChevronUp,
  Eraser,
  Expand,
  Grid3x3,
  Maximize2,
  MousePointer,
  Move,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PersonStanding,
  RotateCcw,
  RotateCw,
  Scale,
  Stamp,
} from 'lucide-react';
import {
  AddonExportConfig,
  AttachmentItem,
  BrushSettings,
  CameraPreset,
  CustomMeshPayload,
  GizmoMode,
  GpuDeviceInfo,
  MaterialSlot,
  MeshTransform,
  ParsedSourceMesh,
  ParsedSourceModel,
  PosePreset,
  SelectionTarget,
  StudioRenderSettings,
  TextureDecalLayer,
  ViewportToolMode,
  WorkspaceTab,
} from './types/gmod';
import { createValveBipedSkeletonOnly, parseSourceMDLBundle } from './source/mdlParser';
import {
  buildModelFromQCAndSMDs,
  buildModelFromSMDFiles,
  computeBoneWorldMatrices,
  parseSMDText,
  QcFixAction,
} from './source/smdCodec';
import { classifyMaterialCategory, decodeVTF, parseVMT } from './source/vtfCodec';
import {
  autoMatchTexturesToSlots,
  buildGeometryFromCustomMesh,
  bytesToImageDataUrl,
  importCustomAccessoryMesh,
  importScenePackageToModel,
  normalizeTexLookupKey,
  payloadFromSourceMesh,
} from './source/meshImporter';
import { deserializeForgeProject } from './source/addonPackager';
import {
  computeAutoPlacement,
  PlacementSlot,
  rotateLocalRotationAroundWorldUp,
} from './source/autoAlign';
import {
  computeHiddenBodyTrianglesForOutfits,
  transferOutfitMeshesToCharacter,
} from './source/boneMapper';
import { collectDroppedItems, collectFileList, VirtualImportedFile } from './source/folderDrop';
import { applyParsedLuaToConfig, parseGModLuaFiles } from './source/luaParser';
import {
  DEFAULT_STUDIO_RENDER_SETTINGS,
  optimizeMaterialSlotsForSource,
  queryWebGLGpuInfo,
} from './source/studioRenderer';
import { Viewport3D, Viewport3DHandle } from './components/Viewport3D';
import { OutlinerSidebar } from './components/OutlinerSidebar';
import { InspectorPanel } from './components/InspectorPanel';
import { ExportModal } from './components/ExportModal';
import { ImportMergeModal, MergeTransferOptions, PendingIncomingModel } from './components/ImportMergeModal';
import { BoneMapperModal } from './components/BoneMapperModal';

const DEFAULT_EXPORT_CONFIG: AddonExportConfig = {
  addonTitle: '',
  modelId: 'custom_playermodel',
  modelNamespace: 'player/custom_pm',
  displayName: 'Custom PlayerModel',
  cArmsModel: 'models/weapons/c_arms_citizen.mdl',
  author: '',
  workshopId: '',
  fastDlMode: 'resource_file',
  gamemodePreset: 'sandbox',
  hogwartsHouse: '',
  hogwartsRank: '',
  hogwartsModelScale: 1.0,
  hogwartsMaxHealth: 100,
  hogwartsArmor: 0,
  hogwartsRunSpeed: 240,
  darkrpEnabled: false,
  darkrpTeam: '',
  darkrpJobName: '',
  darkrpCommand: '',
  darkrpSalary: 50,
  darkrpCategory: '',
  darkrpColor: '#475569',
  darkrpMax: 4,
  darkrpWeapons: '',
  darkrpDescription: '',
  qcSurfaceProp: 'flesh',
  qcAnimPreset: 'male',
  qcIncludeEyeAttachments: true,
  qcIncludeHandAttachments: true,
  qcCustomLines: '',
  qcIncludeOriginalMdlBinaries: false,
};

const DEFAULT_BRUSH_SETTINGS: BrushSettings = {
  color: '#111827',
  sizePx: 14,
  hardness: 0.75,
  opacity: 0.9,
  eraser: false,
  mirrorX: false,
  meshBrushRadius: 0.035,
  sculptDirection: 1,
};

const PAINT_CANVAS_SIZE = 512;

interface MeshMaskUndoEntry {
  meshId: string;
  hiddenTriangles?: number[];
  vertexOffsets?: Float32Array;
}

function bytesToDataUrl(bytes: Uint8Array, fileName: string): Promise<string> {
  const lower = fileName.toLowerCase();
  const mime = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mime });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Görsel okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

function makeBlankMaterialSlot(name: string, namespace: string, idPrefix = 'mat'): MaterialSlot {
  const cleanName = name.replace(/\.vmt$/i, '');
  return {
    id: `${idPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    basetexture: `models/${namespace}/${cleanName}`,
    color2: '#ffffff',
    tintIntensity: 0,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    phong: true,
    phongBoost: 0.8,
    phongExponent: 20,
    rimlight: false,
    halflambert: true,
    nocull: false,
    translucent: false,
    alphatest: false,
    envmap: false,
    roughness: 0.7,
    metalness: 0.1,
    categoryTag: classifyMaterialCategory(cleanName),
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('parts');
  const [model, setModel] = useState<ParsedSourceModel | null>(null);
  const [materials, setMaterials] = useState<MaterialSlot[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [selection, setSelection] = useState<SelectionTarget>(null);
  const [selectedBoneName, setSelectedBoneName] = useState<string>('ValveBiped.Bip01_Head1');
  const [focusedMaterialId, setFocusedMaterialId] = useState<string | null>(null);
  const [exportConfig, setExportConfig] = useState<AddonExportConfig>(DEFAULT_EXPORT_CONFIG);

  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showWireframe, setShowWireframe] = useState(false);
  const [modelYawOffset, setModelYawOffset] = useState(0);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('translate');
  const [toolMode, setToolMode] = useState<ViewportToolMode>('gizmo');
  const [posePreset, setPosePreset] = useState<PosePreset>('bind');
  const [brushSettings, setBrushSettings] = useState<BrushSettings>(DEFAULT_BRUSH_SETTINGS);
  const [activeStampDataUrl, setActiveStampDataUrl] = useState<string>('');
  const [activeStampName, setActiveStampName] = useState<string>('Dövme');

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('threequarter');
  const [cameraTrigger, setCameraTrigger] = useState(0);
  const [focusTrigger, setFocusTrigger] = useState(0);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [outlinerOpen, setOutlinerOpen] = useState(true);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [boneMapperOpen, setBoneMapperOpen] = useState(false);
  const [pendingMerge, setPendingMerge] = useState<PendingIncomingModel | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);

  const [studioSettings, setStudioSettings] = useState<StudioRenderSettings>(
    DEFAULT_STUDIO_RENDER_SETTINGS
  );
  const [gpuInfo, setGpuInfo] = useState<GpuDeviceInfo>(() => queryWebGLGpuInfo());

  const [paintUndoMap, setPaintUndoMap] = useState<Record<string, (string | undefined)[]>>({});
  const [meshMaskUndoStack, setMeshMaskUndoStack] = useState<MeshMaskUndoEntry[]>([]);

  const viewportRef = useRef<Viewport3DHandle>(null);
  const paintCanvasCacheRef = useRef<
    Map<string, { canvas: HTMLCanvasElement; loadedUrl?: string }>
  >(new Map());
  const paintLastFlushRef = useRef<number>(0);

  const globalFileInputRef = useRef<HTMLInputElement>(null);
  const globalFolderInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const syncPaintCacheWithDataUrl = useCallback((materialId: string, dataUrl?: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = PAINT_CANVAS_SIZE;
    canvas.height = PAINT_CANVAS_SIZE;
    const entry = { canvas, loadedUrl: dataUrl };
    paintCanvasCacheRef.current.set(materialId, entry);

    if (dataUrl) {
      const img = new Image();
      img.onload = () => {
        const current = paintCanvasCacheRef.current.get(materialId);
        if (!current || current.canvas !== canvas) return;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, PAINT_CANVAS_SIZE, PAINT_CANVAS_SIZE);
          ctx.drawImage(img, 0, 0, PAINT_CANVAS_SIZE, PAINT_CANVAS_SIZE);
        }
      };
      img.src = dataUrl;
    }
  }, []);

  const handleTriggerCamera = (preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraTrigger((n) => n + 1);
  };

  const handleClearScene = () => {
    setModel(null);
    setMaterials([]);
    setAttachments([]);
    setSelection(null);
    setPendingMerge(null);
    setModelYawOffset(0);
    setPosePreset('bind');
    setToolMode('gizmo');
    setActiveStampDataUrl('');
    setPaintUndoMap({});
    setMeshMaskUndoStack([]);
    paintCanvasCacheRef.current.clear();
    setExportConfig(DEFAULT_EXPORT_CONFIG);
    showToast('Sahne temizlendi.');
  };

  const handleAttachValveBipedSkeleton = () => {
    if (!model) return;
    const bones = createValveBipedSkeletonOnly();
    setModel((prev) =>
      prev
        ? {
            ...prev,
            bones,
            warnings: prev.warnings.filter((w) => !/iskeletsiz|kemik yok/i.test(w)),
          }
        : null
    );
    setSelectedBoneName('ValveBiped.Bip01_Head1');
    showToast('Standart GMod ValveBiped iskeleti eklendi.');
  };

  const handleChangeBodygroupOption = (groupId: string, optionIndex: number) => {
    setModel((prev) =>
      prev
        ? {
            ...prev,
            bodygroups: prev.bodygroups.map((bg) =>
              bg.id === groupId ? { ...bg, activeIndex: optionIndex } : bg
            ),
          }
        : null
    );
  };

  const handleChangeSkin = (skinIndex: number) => {
    setModel((prev) => (prev ? { ...prev, activeSkinIndex: skinIndex } : null));
  };

  const handleRandomizeWardrobe = () => {
    setModel((prev) =>
      prev
        ? {
            ...prev,
            activeSkinIndex:
              prev.skinFamilies.length > 1
                ? Math.floor(Math.random() * prev.skinFamilies.length)
                : prev.activeSkinIndex,
            bodygroups: prev.bodygroups.map((bg) => ({
              ...bg,
              activeIndex:
                bg.options.length > 1
                  ? Math.floor(Math.random() * bg.options.length)
                  : bg.activeIndex,
            })),
          }
        : null
    );
    showToast('Rastgele bodygroup ve skin kombinasyonu uygulandı.');
  };

  const handleUpdateMesh = (id: string, patch: Partial<ParsedSourceMesh>) => {
    setModel((prev) =>
      prev
        ? {
            ...prev,
            meshes: prev.meshes.map((m) => (m.id === id ? { ...m, ...patch } : m)),
          }
        : null
    );
  };

  const handleUpdateMeshTransform = useCallback((id: string, transform: MeshTransform) => {
    setModel((prev) =>
      prev
        ? {
            ...prev,
            meshes: prev.meshes.map((m) => (m.id === id ? { ...m, transform } : m)),
          }
        : null
    );
  }, []);

  const handleDeleteMesh = (id: string) => {
    setModel((prev) => {
      if (!prev) return null;
      const target = prev.meshes.find((m) => m.id === id);
      const removedKey = target?.name;
      return {
        ...prev,
        meshes: prev.meshes.filter((m) => m.id !== id),
        bodygroups: prev.bodygroups.map((bg) => ({
          ...bg,
          options: bg.options.map((opt) => ({
            ...opt,
            meshKeys: removedKey ? opt.meshKeys.filter((k) => k !== removedKey) : opt.meshKeys,
          })),
        })),
      };
    });
    if (selection?.kind === 'mesh' && selection.id === id) {
      setSelection(null);
    }
    showToast('Parça modelden kalıcı olarak silindi.');
  };

  const handleCommitPaintCanvas = useCallback(
    (materialId: string, paintDataUrl: string, pushUndo: boolean) => {
      setMaterials((prev) => {
        const target = prev.find((m) => m.id === materialId);
        if (pushUndo && target) {
          setPaintUndoMap((undoPrev) => {
            const stack = undoPrev[materialId] ?? [];
            return {
              ...undoPrev,
              [materialId]: [...stack.slice(-14), target.paintLayerDataUrl],
            };
          });
        }
        return prev.map((m) =>
          m.id === materialId ? { ...m, paintLayerDataUrl: paintDataUrl } : m
        );
      });
      syncPaintCacheWithDataUrl(materialId, paintDataUrl);
    },
    [syncPaintCacheWithDataUrl]
  );

  const handleUndoPaint = useCallback(
    (materialId: string) => {
      setPaintUndoMap((prev) => {
        const stack = prev[materialId] ?? [];
        if (stack.length === 0) return prev;
        const previousUrl = stack[stack.length - 1];
        setMaterials((mats) =>
          mats.map((m) =>
            m.id === materialId ? { ...m, paintLayerDataUrl: previousUrl } : m
          )
        );
        syncPaintCacheWithDataUrl(materialId, previousUrl);
        return {
          ...prev,
          [materialId]: stack.slice(0, -1),
        };
      });
    },
    [syncPaintCacheWithDataUrl]
  );

  const handlePaintStrokeOnMaterial = useCallback(
    (
      materialId: string,
      uvFrom: [number, number],
      uvTo: [number, number],
      isStart: boolean,
      isEnd: boolean
    ) => {
      const targetMat = materials.find((m) => m.id === materialId);
      if (!targetMat) return;

      if (isStart) {
        setFocusedMaterialId(materialId);
        setPaintUndoMap((prev) => {
          const stack = prev[materialId] ?? [];
          return {
            ...prev,
            [materialId]: [...stack.slice(-14), targetMat.paintLayerDataUrl],
          };
        });
      }

      let entry = paintCanvasCacheRef.current.get(materialId);
      if (!entry) {
        const canvas = document.createElement('canvas');
        canvas.width = PAINT_CANVAS_SIZE;
        canvas.height = PAINT_CANVAS_SIZE;
        entry = { canvas, loadedUrl: targetMat.paintLayerDataUrl };
        paintCanvasCacheRef.current.set(materialId, entry);

        if (targetMat.paintLayerDataUrl) {
          const baseImg = new Image();
          const targetCanvas = canvas;
          baseImg.onload = () => {
            const c = targetCanvas.getContext('2d');
            if (!c) return;
            c.save();
            c.globalCompositeOperation = 'destination-over';
            c.drawImage(baseImg, 0, 0, PAINT_CANVAS_SIZE, PAINT_CANVAS_SIZE);
            c.restore();
            const merged = targetCanvas.toDataURL('image/png');
            setMaterials((prev) =>
              prev.map((m) => (m.id === materialId ? { ...m, paintLayerDataUrl: merged } : m))
            );
          };
          baseImg.src = targetMat.paintLayerDataUrl;
        }
      }

      const ctx = entry.canvas.getContext('2d');
      if (!ctx) return;

      const x0 = uvFrom[0] * PAINT_CANVAS_SIZE;
      const y0 = uvFrom[1] * PAINT_CANVAS_SIZE;
      const x1 = uvTo[0] * PAINT_CANVAS_SIZE;
      const y1 = uvTo[1] * PAINT_CANVAS_SIZE;
      const brushWidth = Math.max(1, brushSettings.sizePx);
      const blurPx = (1 - brushSettings.hardness) * brushWidth * 0.45;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = brushWidth;
      ctx.globalAlpha = Math.max(0.05, Math.min(1, brushSettings.opacity));
      if (brushSettings.eraser) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
        ctx.fillStyle = 'rgba(0,0,0,1)';
        ctx.shadowColor = 'rgba(0,0,0,1)';
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = brushSettings.color;
        ctx.fillStyle = brushSettings.color;
        ctx.shadowColor = brushSettings.color;
      }
      ctx.shadowBlur = blurPx;

      const drawDabOrLine = (sx0: number, sy0: number, sx1: number, sy1: number) => {
        if (Math.hypot(sx1 - sx0, sy1 - sy0) < 0.75) {
          ctx.beginPath();
          ctx.arc(sx1, sy1, brushWidth * 0.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(sx0, sy0);
          ctx.lineTo(sx1, sy1);
          ctx.stroke();
        }
      };

      drawDabOrLine(x0, y0, x1, y1);
      if (brushSettings.mirrorX) {
        drawDabOrLine(PAINT_CANVAS_SIZE - x0, y0, PAINT_CANVAS_SIZE - x1, y1);
      }
      ctx.restore();

      const now = performance.now();
      if (isStart || isEnd || now - paintLastFlushRef.current >= 45) {
        paintLastFlushRef.current = now;
        const nextUrl = entry.canvas.toDataURL('image/png');
        entry.loadedUrl = nextUrl;
        setMaterials((prev) =>
          prev.map((m) => (m.id === materialId ? { ...m, paintLayerDataUrl: nextUrl } : m))
        );
      }
    },
    [brushSettings, materials]
  );

  const handleAddDecal = useCallback((materialId: string, decal: TextureDecalLayer) => {
    setMaterials((prev) =>
      prev.map((m) =>
        m.id === materialId ? { ...m, decals: [...(m.decals ?? []), decal] } : m
      )
    );
  }, []);

  const handleUpdateDecal = useCallback(
    (materialId: string, decalId: string, patch: Partial<TextureDecalLayer>) => {
      setMaterials((prev) =>
        prev.map((m) =>
          m.id === materialId
            ? {
                ...m,
                decals: (m.decals ?? []).map((d) =>
                  d.id === decalId ? { ...d, ...patch } : d
                ),
              }
            : m
        )
      );
    },
    []
  );

  const handleRemoveDecal = useCallback((materialId: string, decalId: string) => {
    setMaterials((prev) =>
      prev.map((m) =>
        m.id === materialId
          ? { ...m, decals: (m.decals ?? []).filter((d) => d.id !== decalId) }
          : m
      )
    );
  }, []);

  const handleStampDecalAtUV = useCallback(
    (materialId: string, u: number, v: number) => {
      if (!activeStampDataUrl) {
        setFocusedMaterialId(materialId);
        setActiveTab('paint');
        showToast('Önce "Doku & Boyama" sekmesinden bir dövme / desen seçin veya yükleyin.', 'error');
        return;
      }
      const newDecal: TextureDecalLayer = {
        id: `decal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: activeStampName || 'Dövme',
        dataUrl: activeStampDataUrl,
        u,
        v,
        scale: 0.16,
        rotationDeg: 0,
        opacity: 0.88,
        blendMode: 'multiply',
        visible: true,
      };
      handleAddDecal(materialId, newDecal);
      setFocusedMaterialId(materialId);
      showToast(`"${newDecal.name}" model üzerine basıldı.`);
    },
    [activeStampDataUrl, activeStampName, handleAddDecal, showToast]
  );

  const handleEraseTrianglesAtPoint = useCallback(
    (
      meshId: string,
      pointBindSpace: [number, number, number],
      radius: number,
      isStart: boolean
    ) => {
      setModel((prev) => {
        if (!prev) return null;
        const target = prev.meshes.find((m) => m.id === meshId);
        if (!target) return prev;

        if (isStart) {
          setMeshMaskUndoStack((undo) => [
            ...undo.slice(-14),
            {
              meshId,
              hiddenTriangles: target.hiddenTriangles ? [...target.hiddenTriangles] : undefined,
              vertexOffsets: target.vertexOffsets ? new Float32Array(target.vertexOffsets) : undefined,
            },
          ]);
        }

        const existing = new Set<number>(target.hiddenTriangles ?? []);
        const triCount = Math.floor(target.indices.length / 3);
        const r2 = radius * radius;
        const [px, py, pz] = pointBindSpace;
        let changed = false;

        for (let t = 0; t < triCount; t++) {
          if (existing.has(t)) continue;
          const i0 = target.indices[t * 3];
          const i1 = target.indices[t * 3 + 1];
          const i2 = target.indices[t * 3 + 2];
          const cx =
            (target.positions[i0 * 3] + target.positions[i1 * 3] + target.positions[i2 * 3]) / 3;
          const cy =
            (target.positions[i0 * 3 + 1] +
              target.positions[i1 * 3 + 1] +
              target.positions[i2 * 3 + 1]) /
            3;
          const cz =
            (target.positions[i0 * 3 + 2] +
              target.positions[i1 * 3 + 2] +
              target.positions[i2 * 3 + 2]) /
            3;
          const d2 = (cx - px) ** 2 + (cy - py) ** 2 + (cz - pz) ** 2;
          if (d2 <= r2) {
            existing.add(t);
            changed = true;
          }
        }

        if (!changed) return prev;
        return {
          ...prev,
          meshes: prev.meshes.map((m) =>
            m.id === meshId ? { ...m, hiddenTriangles: Array.from(existing) } : m
          ),
        };
      });
    },
    []
  );

  const handleSculptMeshAtPoint = useCallback(
    (
      meshId: string,
      pointBindSpace: [number, number, number],
      _normalBindSpace: [number, number, number],
      radius: number,
      dir: 1 | -1,
      isStart: boolean
    ) => {
      setModel((prev) => {
        if (!prev) return null;
        const target = prev.meshes.find((m) => m.id === meshId);
        if (!target) return prev;

        if (isStart) {
          setMeshMaskUndoStack((undo) => [
            ...undo.slice(-14),
            {
              meshId,
              hiddenTriangles: target.hiddenTriangles ? [...target.hiddenTriangles] : undefined,
              vertexOffsets: target.vertexOffsets ? new Float32Array(target.vertexOffsets) : undefined,
            },
          ]);
        }

        const vertCount = Math.floor(target.positions.length / 3);
        const offsets = target.vertexOffsets
          ? new Float32Array(target.vertexOffsets)
          : new Float32Array(target.positions.length);
        const [px, py, pz] = pointBindSpace;
        const r2 = radius * radius;
        const step = dir * 0.0028;
        let touched = false;

        for (let i = 0; i < vertCount; i++) {
          const vx = target.positions[i * 3] + offsets[i * 3];
          const vy = target.positions[i * 3 + 1] + offsets[i * 3 + 1];
          const vz = target.positions[i * 3 + 2] + offsets[i * 3 + 2];
          const d2 = (vx - px) ** 2 + (vy - py) ** 2 + (vz - pz) ** 2;
          if (d2 <= r2) {
            const dist = Math.sqrt(d2);
            const falloff = 1 - dist / Math.max(0.0001, radius);
            const nx = target.normals[i * 3] ?? 0;
            const ny = target.normals[i * 3 + 1] ?? 1;
            const nz = target.normals[i * 3 + 2] ?? 0;
            offsets[i * 3] += nx * step * falloff;
            offsets[i * 3 + 1] += ny * step * falloff;
            offsets[i * 3 + 2] += nz * step * falloff;
            touched = true;
          }
        }

        if (!touched) return prev;
        return {
          ...prev,
          meshes: prev.meshes.map((m) =>
            m.id === meshId ? { ...m, vertexOffsets: offsets } : m
          ),
        };
      });
    },
    []
  );

  const handleUndoMeshMask = useCallback(() => {
    setMeshMaskUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setModel((m) =>
        m
          ? {
              ...m,
              meshes: m.meshes.map((mesh) =>
                mesh.id === last.meshId
                  ? {
                      ...mesh,
                      hiddenTriangles: last.hiddenTriangles,
                      vertexOffsets: last.vertexOffsets,
                    }
                  : mesh
              ),
            }
          : null
      );
      showToast('Son 3D silgi / şekil adımı geri alındı.');
      return prev.slice(0, -1);
    });
  }, [showToast]);

  const handleAutoHideCoveredBody = useCallback(() => {
    if (!model) return;
    const outfitRegex =
      /robe|cape|cloak|coat|shirt|pant|trouser|vest|dress|jacket|skirt|boot|shoe|outfit|tunic|uniform|sweater|hoodie|armor/i;
    const outfitMeshes = model.meshes.filter(
      (m) => m.visible !== false && (m.id.startsWith('outfit_') || outfitRegex.test(m.bodypartName))
    );
    const bodyMeshes = model.meshes.filter(
      (m) =>
        m.visible !== false &&
        !outfitMeshes.includes(m) &&
        !/eye|iris|teeth|tongue|lash|brow|head|face/i.test(m.bodypartName)
    );

    if (outfitMeshes.length === 0 || bodyMeshes.length === 0) {
      showToast(
        'Otomatik gizlenecek kıyafet ve alt gövde çifti bulunamadı. Manuel olarak 3D Üçgen Silgi kullanabilirsiniz.',
        'error'
      );
      return;
    }

    const hiddenMap = computeHiddenBodyTrianglesForOutfits(bodyMeshes, outfitMeshes, 0.018);
    if (hiddenMap.size === 0) {
      showToast('Kıyafet altında taşan yeni gövde üçgeni tespit edilmedi.');
      return;
    }

    let totalHidden = 0;
    const undoEntries: MeshMaskUndoEntry[] = [];
    for (const bm of bodyMeshes) {
      if (hiddenMap.has(bm.id)) {
        undoEntries.push({
          meshId: bm.id,
          hiddenTriangles: bm.hiddenTriangles ? [...bm.hiddenTriangles] : undefined,
          vertexOffsets: bm.vertexOffsets ? new Float32Array(bm.vertexOffsets) : undefined,
        });
      }
    }

    setMeshMaskUndoStack((prev) => [...prev.slice(-10), ...undoEntries]);
    setModel((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        meshes: prev.meshes.map((m) => {
          const nextHidden = hiddenMap.get(m.id);
          if (!nextHidden) return m;
          totalHidden += nextHidden.length - (m.hiddenTriangles?.length ?? 0);
          return { ...m, hiddenTriangles: nextHidden };
        }),
      };
    });
    showToast(`Kıyafet altındaki ${Math.max(0, totalHidden)} gövde üçgeni gizlendi.`);
  }, [model, showToast]);

  // Refresh GPU hardware info from mounted WebGL2 viewport context
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const info = viewportRef.current?.getGpuInfo();
      if (info) setGpuInfo(info);
    }, 200);
    return () => window.clearTimeout(timer);
  }, []);

  // Global keyboard shortcuts (Ctrl+Z undo, W/E/R gizmos, F focus, H toggle dock, Esc reset tool)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (activeTab === 'paint' || toolMode === 'paint') {
          const activeId = focusedMaterialId ?? materials[0]?.id;
          if (activeId && paintUndoMap[activeId]?.length) {
            e.preventDefault();
            handleUndoPaint(activeId);
          }
        } else if (
          toolMode === 'erase_tri' ||
          toolMode === 'sculpt_inflate' ||
          meshMaskUndoStack.length > 0
        ) {
          if (meshMaskUndoStack.length > 0) {
            e.preventDefault();
            handleUndoMeshMask();
          }
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'w') {
        e.preventDefault();
        setToolMode('gizmo');
        setGizmoMode('translate');
      } else if (key === 'e') {
        e.preventDefault();
        setToolMode('gizmo');
        setGizmoMode('rotate');
      } else if (key === 'r') {
        e.preventDefault();
        setToolMode('gizmo');
        setGizmoMode('scale');
      } else if (key === 'f' && model) {
        e.preventDefault();
        setFocusTrigger((n) => n + 1);
      } else if (key === 'h') {
        e.preventDefault();
        setDockCollapsed((v) => !v);
      } else if (e.key === 'Escape') {
        if (toolMode !== 'gizmo') {
          setToolMode('gizmo');
        } else {
          setSelection(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    toolMode,
    focusedMaterialId,
    materials,
    model,
    paintUndoMap,
    meshMaskUndoStack.length,
    handleUndoPaint,
    handleUndoMeshMask,
  ]);

  const addOrReplaceWithPayload = (
    payload: CustomMeshPayload,
    replaceMeshId?: string,
    activeModelOverride?: ParsedSourceModel,
    incomingBones?: ParsedSourceModel['bones'],
    linkedMaterialId?: string
  ) => {
    const activeModel = activeModelOverride ?? model;
    if (!activeModel) return;

    const replaceTarget = replaceMeshId
      ? activeModel.meshes.find((m) => m.id === replaceMeshId)
      : undefined;

    const placement = computeAutoPlacement(
      payload,
      activeModel.bones,
      selectedBoneName,
      replaceTarget,
      activeModel,
      incomingBones
    );

    if (replaceTarget) {
      handleDeleteMesh(replaceTarget.id);
    }

    const newItem: AttachmentItem = {
      id: `part_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: payload.name,
      targetBoneName: placement.targetBoneName,
      position: placement.position,
      rotation: placement.rotation,
      scale: placement.scale,
      visible: true,
      color: linkedMaterialId ? '#ffffff' : '#cbd5e1',
      roughness: 0.65,
      metalness: 0.1,
      materialId: linkedMaterialId,
      customMeshData: payload,
      qcMode: 'bodygroup',
      targetBodygroupName: placement.suggestedBodygroupName,
      autoAlignedNote: placement.note,
    };

    setAttachments((prev) => [...prev, newItem]);
    setSelection({ kind: 'attachment', id: newItem.id });
    setSelectedBoneName(placement.targetBoneName);
    showToast(`${payload.name}: ${placement.note}`);
  };

  const handleImportAccessoryFiles = async (
    fileList: FileList | File[],
    replaceMeshId?: string
  ) => {
    try {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const vFiles = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          virtualPath: f.name,
          bytes: new Uint8Array(await f.arrayBuffer()),
        }))
      );

      const primaryMeshFile = files.find((f) =>
        /\.(glb|gltf|fbx|obj|dae|smd)$/i.test(f.name)
      );

      if (!primaryMeshFile) {
        await processVirtualFiles(vFiles);
        return;
      }

      // If no base model is loaded yet, treat single product/mesh as a standalone editable model
      if (!model && !replaceMeshId) {
        await processVirtualFiles(vFiles);
        return;
      }

      const lower = primaryMeshFile.name.toLowerCase();
      const ns = exportConfig.modelNamespace.replace(/^models\//, '') || 'player/custom_pm';
      let payload: CustomMeshPayload;
      let parsedBones = model?.bones;
      let linkedMatId: string | undefined;

      if (lower.endsWith('.smd')) {
        const text = await primaryMeshFile.text();
        const parsed = parseSMDText(text, primaryMeshFile.name.replace(/\.smd$/i, ''));
        payload = parsed.mesh;
        if (parsed.bones.length > 0) {
          parsedBones = parsed.bones;
        }
        const matKey = normalizeTexLookupKey(parsed.materialNames[0] || payload.name);
        const existingMat = materials.find(
          (m) => normalizeTexLookupKey(m.name) === matKey
        );
        const texCandidates = vFiles.filter((f) =>
          /\.(vtf|png|jpg|jpeg|webp|tga)$/i.test(f.name)
        );
        if (existingMat && texCandidates.length === 0) {
          linkedMatId = existingMat.id;
        } else if (texCandidates.length > 0 || parsed.materialNames.length > 0) {
          const slot = makeBlankMaterialSlot(
            parsed.materialNames[0] || payload.name,
            ns,
            'smd_part'
          );
          if (texCandidates.length > 0) {
            await autoMatchTexturesToSlots([slot], texCandidates);
            if (!slot.previewDataUrl) {
              const firstUrl = await bytesToImageDataUrl(
                texCandidates[0].bytes,
                texCandidates[0].name
              );
              if (firstUrl) {
                slot.previewDataUrl = firstUrl;
                slot.sourceFormat = `${texCandidates[0].name} -> VTF RGBA8888`;
              }
            }
          }
          if (slot.previewDataUrl || !existingMat) {
            setMaterials((prev) => [...prev, slot]);
            linkedMatId = slot.id;
          } else if (existingMat) {
            linkedMatId = existingMat.id;
          }
        }
      } else {
        const primaryV = vFiles.find((v) => v.name === primaryMeshFile.name)!;
        const extraV = vFiles.filter((v) => v !== primaryV);
        const imp = await importScenePackageToModel(primaryV, extraV, ns);
        if (imp.materials.length > 0 && extraV.length > 0) {
          await autoMatchTexturesToSlots(imp.materials, extraV);
        }
        payload = imp.singlePayload ?? (await importCustomAccessoryMesh(primaryMeshFile));
        if (imp.model.bones.length > 0) parsedBones = imp.model.bones;

        const bestMat =
          imp.materials.find((m) => Boolean(m.previewDataUrl)) ?? imp.materials[0];
        if (bestMat) {
          const existingMat = materials.find(
            (m) =>
              normalizeTexLookupKey(m.name) === normalizeTexLookupKey(bestMat.name) &&
              Boolean(m.previewDataUrl)
          );
          if (!bestMat.previewDataUrl && existingMat) {
            linkedMatId = existingMat.id;
          } else {
            setMaterials((prev) => [...prev, ...imp.materials]);
            linkedMatId = bestMat.id;
          }
        }
      }

      addOrReplaceWithPayload(payload, replaceMeshId, undefined, parsedBones, linkedMatId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Parça içe aktarılamadı.', 'error');
    }
  };

  const handleAutoAlignAttachment = (id: string) => {
    if (!model) return;
    const item = attachments.find((a) => a.id === id);
    if (!item) return;
    const placement = computeAutoPlacement(
      item.customMeshData,
      model.bones,
      item.targetBoneName,
      undefined,
      model
    );
    setAttachments((prev) =>
      prev.map((a) =>
        a.id === id
          ? {
              ...a,
              targetBoneName: placement.targetBoneName,
              position: placement.position,
              rotation: placement.rotation,
              scale: placement.scale,
              autoAlignedNote: placement.note,
            }
          : a
      )
    );
    setSelectedBoneName(placement.targetBoneName);
    showToast(placement.note);
  };

  const handlePlaceAttachmentAtSlot = (id: string, slot: PlacementSlot) => {
    if (!model) return;
    const item = attachments.find((a) => a.id === id);
    if (!item) return;
    const placement = computeAutoPlacement(
      item.customMeshData,
      model.bones,
      item.targetBoneName,
      undefined,
      model,
      undefined,
      slot
    );
    setAttachments((prev) =>
      prev.map((a) =>
        a.id === id
          ? {
              ...a,
              targetBoneName: placement.targetBoneName,
              position: placement.position,
              rotation: placement.rotation,
              scale: placement.scale,
              autoAlignedNote: placement.note,
            }
          : a
      )
    );
    setSelectedBoneName(placement.targetBoneName);
    showToast(placement.note);
  };

  const handleFlipAttachmentYaw = (id: string, deltaYawDeg: number) => {
    if (!model) return;
    const item = attachments.find((a) => a.id === id);
    if (!item) return;
    const boneMats = computeBoneWorldMatrices(model.bones);
    const bone = model.bones.find((b) => b.name === item.targetBoneName) ?? model.bones[0];
    const boneWorld = bone ? (boneMats.get(bone.id) ?? new THREE.Matrix4()) : new THREE.Matrix4();
    const nextRot = rotateLocalRotationAroundWorldUp(item.rotation, boneWorld, deltaYawDeg);
    setAttachments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, rotation: nextRot } : a))
    );
  };

  const handlePromoteAttachmentToBodygroup = (id: string) => {
    const item = attachments.find((a) => a.id === id);
    if (!item || !model) return;

    const geo = buildGeometryFromCustomMesh(item.customMeshData);
    const boneMats = computeBoneWorldMatrices(model.bones);
    const targetBone = model.bones.find((b) => b.name === item.targetBoneName) ?? model.bones[0];
    const boneId = targetBone?.id ?? 0;
    const boneWorld = boneMats.get(boneId) ?? new THREE.Matrix4();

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
    const normalMat = new THREE.Matrix3().getNormalMatrix(finalMat);

    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const posAttr = nonIdx.getAttribute('position');
    const normAttr = nonIdx.getAttribute('normal');
    const uvAttr = nonIdx.getAttribute('uv');
    const count = posAttr.count;

    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const indices = new Uint32Array(count);
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);

    const vPos = new THREE.Vector3();
    const vNorm = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      vPos.fromBufferAttribute(posAttr, i).applyMatrix4(finalMat);
      if (normAttr) vNorm.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      else vNorm.set(0, 1, 0);
      positions[i * 3] = vPos.x;
      positions[i * 3 + 1] = vPos.y;
      positions[i * 3 + 2] = vPos.z;
      normals[i * 3] = vNorm.x;
      normals[i * 3 + 1] = vNorm.y;
      normals[i * 3 + 2] = vNorm.z;
      uvs[i * 2] = uvAttr ? uvAttr.getX(i) : 0;
      uvs[i * 2 + 1] = uvAttr ? uvAttr.getY(i) : 0;
      indices[i] = i;
      skinIndices[i * 4] = boneId;
      skinWeights[i * 4] = 1.0;
    }

    geo.dispose();
    if (nonIdx !== geo) nonIdx.dispose();

    const meshKey = `promoted_${Date.now()}`;
    const groupName = item.targetBodygroupName || 'Ekstra';
    const matIdx = item.materialId
      ? Math.max(0, materials.findIndex((m) => m.id === item.materialId))
      : 0;

    const newMesh: ParsedSourceMesh = {
      id: meshKey,
      name: meshKey,
      bodypartName: `${groupName}:${item.name}`,
      materialIndex: matIdx,
      positions,
      normals,
      uvs,
      indices,
      skinIndices,
      skinWeights,
      visible: true,
    };

    setModel((prev) => {
      if (!prev) return null;
      const existingIdx = prev.bodygroups.findIndex(
        (bg) => bg.name.toLowerCase() === groupName.toLowerCase()
      );
      const nextBodygroups = [...prev.bodygroups];

      if (existingIdx >= 0) {
        const grp = nextBodygroups[existingIdx];
        const nextOptIdx = grp.options.length;
        nextBodygroups[existingIdx] = {
          ...grp,
          activeIndex: nextOptIdx,
          options: [
            ...grp.options,
            {
              index: nextOptIdx,
              name: item.name,
              isBlank: false,
              meshKeys: [meshKey],
              triangleCount: Math.floor(count / 3),
              vertexCount: count,
            },
          ],
        };
      } else {
        nextBodygroups.push({
          id: `bg_custom_${Date.now()}`,
          index: nextBodygroups.length,
          name: groupName,
          activeIndex: 1,
          options: [
            {
              index: 0,
              name: 'Yok (Blank)',
              isBlank: true,
              meshKeys: [],
              triangleCount: 0,
              vertexCount: 0,
            },
            {
              index: 1,
              name: item.name,
              isBlank: false,
              meshKeys: [meshKey],
              triangleCount: Math.floor(count / 3),
              vertexCount: count,
            },
          ],
        });
      }

      return {
        ...prev,
        meshes: [...prev.meshes, newMesh],
        bodygroups: nextBodygroups,
      };
    });

    setAttachments((prev) => prev.filter((a) => a.id !== id));
    setSelection({ kind: 'mesh', id: meshKey });
    showToast(`"${item.name}" → "${groupName}" bodygroup seçicisine eklendi!`);
  };

  const buildMaterialsFromBundle = (
    parsed: ParsedSourceModel,
    vmtFiles: VirtualImportedFile[],
    vtfFiles: VirtualImportedFile[],
    decoder: TextDecoder
  ): MaterialSlot[] => {
    const baseNs =
      parsed.cdMaterials[0]?.replace(/^models\//, '').replace(/\/+$/, '') ||
      `player/${parsed.modelName}`;

    const slots: MaterialSlot[] = parsed.textureNames.map((tName, idx) =>
      makeBlankMaterialSlot(tName, baseNs, `mdl_mat_${idx}`)
    );

    for (const vmt of vmtFiles) {
      const text = decoder.decode(vmt.bytes);
      const vmtBase = vmt.name.replace(/\.vmt$/i, '');
      const parsedVmt = parseVMT(text, vmtBase);
      const target =
        slots.find((m) => normalizeTexLookupKey(m.name) === normalizeTexLookupKey(vmtBase)) ??
        slots.find((m) => vmt.virtualPath.toLowerCase().includes(m.name.toLowerCase()));
      if (target) {
        Object.assign(target, parsedVmt);
      } else {
        const extra = makeBlankMaterialSlot(vmtBase, baseNs, 'extra_vmt');
        Object.assign(extra, parsedVmt);
        slots.push(extra);
      }
    }

    const decodedVtfs: { file: VirtualImportedFile; decoded: ReturnType<typeof decodeVTF> }[] = [];
    for (const vtf of vtfFiles) {
      try {
        decodedVtfs.push({ file: vtf, decoded: decodeVTF(vtf.bytes) });
      } catch {
        // Ignore corrupt VTF
      }
    }

    for (const { file: vtf, decoded } of decodedVtfs) {
      const vtfPathLower = vtf.virtualPath
        .toLowerCase()
        .replace(/\\/g, '/')
        .replace(/\.vtf$/i, '');
      const vtfBase = vtf.name.replace(/\.vtf$/i, '').toLowerCase();
      const vtfNorm = normalizeTexLookupKey(vtfBase);

      let attachedAsAux = false;

      // 1) Check explicit VMT $bumpmap or _n / _normal / _bump suffix
      const bumpTargets = slots.filter((m) => {
        if (m.bumpmap) {
          const bumpFull = m.bumpmap.toLowerCase().replace(/^materials\//, '').replace(/\.vtf$/i, '');
          const bumpBase = bumpFull.split('/').pop() || '';
          if (vtfPathLower.endsWith(bumpFull) || bumpBase === vtfBase) return true;
        }
        return (
          /(_n|_normal|_bump|_nrm)$/i.test(vtfBase) &&
          normalizeTexLookupKey(m.name) === vtfNorm
        );
      });
      for (const bmSlot of bumpTargets) {
        bmSlot.bumpmapDataUrl = decoded.dataUrl;
        bmSlot.bumpmapVtfBuffer = vtf.bytes;
        attachedAsAux = true;
      }

      // 2) Check phong / illum / detail suffixes
      if (/(_phong|_spec|_rough|_exp)$/i.test(vtfBase)) {
        const phTarget = slots.find((m) => normalizeTexLookupKey(m.name) === vtfNorm);
        if (phTarget) {
          phTarget.phong = true;
          phTarget.phongMaskDataUrl = decoded.dataUrl;
          phTarget.phongMaskVtfBuffer = vtf.bytes;
          attachedAsAux = true;
        }
      }
      if (/(_illum|_emissive|_glow)$/i.test(vtfBase)) {
        const ilTarget = slots.find((m) => normalizeTexLookupKey(m.name) === vtfNorm);
        if (ilTarget) {
          ilTarget.selfillum = true;
          ilTarget.selfIllumDataUrl = decoded.dataUrl;
          ilTarget.selfIllumVtfBuffer = vtf.bytes;
          attachedAsAux = true;
        }
      }
      if (/(_detail)$/i.test(vtfBase)) {
        const dtTarget = slots.find((m) => normalizeTexLookupKey(m.name) === vtfNorm);
        if (dtTarget) {
          dtTarget.detailDataUrl = decoded.dataUrl;
          dtTarget.detailVtfBuffer = vtf.bytes;
          dtTarget.detailScale = dtTarget.detailScale ?? 4;
          attachedAsAux = true;
        }
      }

      if (attachedAsAux) continue;

      const matchedSlots = slots.filter((m) => {
        const btFull = m.basetexture
          .toLowerCase()
          .replace(/^materials\//, '')
          .replace(/\.vtf$/i, '');
        const btBase = btFull.split('/').pop() || '';
        return (
          vtfPathLower.endsWith(btFull) ||
          btBase === vtfBase ||
          m.name.toLowerCase() === vtfBase ||
          normalizeTexLookupKey(m.name) === vtfNorm
        );
      });

      for (const target of matchedSlots) {
        target.previewDataUrl = decoded.dataUrl;
        target.vtfBuffer = vtf.bytes;
        target.sourceWidth = decoded.width;
        target.sourceHeight = decoded.height;
        target.sourceFormat = `VTF v${decoded.version} (${decoded.formatName})`;
      }

      if (matchedSlots.length === 0) {
        const orphan = makeBlankMaterialSlot(vtf.name.replace(/\.vtf$/i, ''), baseNs, 'vtf');
        orphan.previewDataUrl = decoded.dataUrl;
        orphan.vtfBuffer = vtf.bytes;
        orphan.sourceWidth = decoded.width;
        orphan.sourceHeight = decoded.height;
        orphan.sourceFormat = `VTF v${decoded.version} (${decoded.formatName})`;
        slots.push(orphan);
      }
    }

    return slots;
  };

  const applyNewMainModel = (
    parsed: ParsedSourceModel,
    newMats: MaterialSlot[],
    nextConfig: AddonExportConfig,
    mdlName: string,
    vtfCount: number,
    luaCount: number
  ) => {
    setModel(parsed);
    setMaterials(newMats);
    setAttachments([]);
    setSelection(null);
    setFocusedMaterialId(newMats[0]?.id ?? null);
    setModelYawOffset(0);
    setPosePreset('bind');
    setToolMode('gizmo');
    setPaintUndoMap({});
    setMeshMaskUndoStack([]);
    paintCanvasCacheRef.current.clear();
    setExportConfig(nextConfig);

    const defaultBone =
      parsed.bones.find((b) => /head/i.test(b.name))?.name ??
      parsed.bones[0]?.name ??
      'ValveBiped.Bip01_Head1';
    setSelectedBoneName(defaultBone);

    if (parsed.isStandaloneViewer || parsed.bones.length === 0) {
      window.setTimeout(() => setFocusTrigger((n) => n + 1), 60);
    }

    const extraNotes = [
      parsed.bodygroups.length > 0
        ? `${parsed.bodygroups.length} bodygroup`
        : `${parsed.meshes.length} parça`,
      `${newMats.length} materyal`,
      vtfCount > 0 ? `${vtfCount} VTF` : null,
      luaCount > 0 ? `${luaCount} Lua` : null,
    ]
      .filter(Boolean)
      .join(', ');
    showToast(`${mdlName} yüklendi (${parsed.bones.length} kemik, ${extraNotes}).`);
  };

  const processVirtualFiles = async (
    vFiles: VirtualImportedFile[],
    forceMergePrompt = false
  ) => {
    if (vFiles.length === 0) return;

    const decoder = new TextDecoder('utf-8');
    const vtfFiles = vFiles.filter((f) => f.name.toLowerCase().endsWith('.vtf'));
    const vmtFiles = vFiles.filter((f) => f.name.toLowerCase().endsWith('.vmt'));
    const luaFiles = vFiles.filter((f) => f.name.toLowerCase().endsWith('.lua'));
    const imgFiles = vFiles.filter((f) => /\.(png|jpg|jpeg|webp|tga)$/i.test(f.name));

    // 0. Check for lossless Forge Project snapshot (fixes exported ZIP round-trip!)
    const projectFile = vFiles.find((f) => f.name.toLowerCase() === 'forge_project.json');
    if (projectFile) {
      const restored = deserializeForgeProject(decoder.decode(projectFile.bytes));
      if (restored) {
        // Re-link binary VTF & MDL buffers present in ZIP
        for (const vtf of vtfFiles) {
          const vBase = vtf.name.replace(/\.vtf$/i, '').toLowerCase();
          for (const slot of restored.materials) {
            const mBase = slot.name.replace(/\.vmt$/i, '').toLowerCase();
            if (vBase === mBase && !slot.vtfBuffer) {
              slot.vtfBuffer = vtf.bytes;
            } else if (vBase === `${mBase}_n` && !slot.bumpmapVtfBuffer) {
              slot.bumpmapVtfBuffer = vtf.bytes;
            } else if (vBase === `${mBase}_phong` && !slot.phongMaskVtfBuffer) {
              slot.phongMaskVtfBuffer = vtf.bytes;
            } else if (vBase === `${mBase}_illum` && !slot.selfIllumVtfBuffer) {
              slot.selfIllumVtfBuffer = vtf.bytes;
            } else if (vBase === `${mBase}_detail` && !slot.detailVtfBuffer) {
              slot.detailVtfBuffer = vtf.bytes;
            }
          }
        }
        vFiles
          .filter((f) => /\.(mdl|vvd|vtx|phy)$/i.test(f.name))
          .forEach((bf) => {
            restored.model.rawFiles[bf.name] = bf.bytes;
          });

        if (model && forceMergePrompt) {
          setPendingMerge({
            incomingModel: restored.model,
            incomingMaterials: restored.materials,
            fileName: `${restored.config.modelId}.zip`,
          });
          return;
        }

        applyNewMainModel(
          restored.model,
          restored.materials,
          restored.config,
          `${restored.config.modelId} (Proje ZIP)`,
          vtfFiles.length,
          luaFiles.length
        );
        setAttachments(restored.attachments);
        showToast(
          `Addon projesi kayıpsız geri yüklendi (${restored.model.meshes.length} parça, ${restored.attachments.length} ek, ${restored.materials.length} materyal).`
        );
        return;
      }
    }

    const allMdls = vFiles.filter((f) => f.name.toLowerCase().endsWith('.mdl'));
    const mdlFile =
      allMdls.find(
        (f) => /player/i.test(f.virtualPath) && !/c_arms|arms|anm|shared/i.test(f.name)
      ) ??
      allMdls.find((f) => !/c_arms|arms|anm|shared|^v_|^w_/i.test(f.name)) ??
      allMdls[0];

    const cArmsMdl = allMdls.find((f) => f !== mdlFile && /c_arms|arms/i.test(f.name));

    const mdlStem = mdlFile ? mdlFile.name.replace(/\.mdl$/i, '').toLowerCase() : '';
    const vvdFile =
      (mdlStem && vFiles.find((f) => f.name.toLowerCase() === `${mdlStem}.vvd`)) ||
      vFiles.find((f) => f.name.toLowerCase().endsWith('.vvd'));
    const vtxFile =
      (mdlStem && vFiles.find((f) => f.name.toLowerCase() === `${mdlStem}.dx90.vtx`)) ||
      vFiles.find((f) => f.name.toLowerCase().endsWith('.dx90.vtx')) ||
      (mdlStem && vFiles.find((f) => f.name.toLowerCase() === `${mdlStem}.vtx`)) ||
      vFiles.find((f) => f.name.toLowerCase().endsWith('.vtx'));
    const phyFile =
      (mdlStem && vFiles.find((f) => f.name.toLowerCase() === `${mdlStem}.phy`)) ||
      vFiles.find((f) => f.name.toLowerCase().endsWith('.phy'));
    const qcFile = vFiles.find((f) => f.name.toLowerCase().endsWith('.qc'));
    const allSmds = vFiles.filter((f) => f.name.toLowerCase().endsWith('.smd'));
    const smdFiles = allSmds.filter((f) => !/^(ragdoll|idle|anims?|phymodel)\b/i.test(f.name));
    const activeSmds = smdFiles.length > 0 ? smdFiles : allSmds;
    const sceneMeshFiles = vFiles.filter((f) => /\.(glb|gltf|fbx|obj|dae)$/i.test(f.name));

    let nextConfig = { ...exportConfig };

    let parsedLuaInfo: ReturnType<typeof parseGModLuaFiles> | null = null;
    if (luaFiles.length > 0) {
      parsedLuaInfo = parseGModLuaFiles(
        luaFiles.map((lf) => ({ name: lf.virtualPath, content: decoder.decode(lf.bytes) }))
      );
      nextConfig = applyParsedLuaToConfig(nextConfig, parsedLuaInfo);
    }

    if (cArmsMdl && !parsedLuaInfo?.handsPath) {
      const mIdx = cArmsMdl.virtualPath.toLowerCase().indexOf('models/');
      if (mIdx >= 0) {
        nextConfig.cArmsModel = cArmsMdl.virtualPath.slice(mIdx);
      }
    }

    if (mdlFile) {
      try {
        let parsed = parseSourceMDLBundle({
          mdl: mdlFile.bytes,
          mdlFileName: mdlFile.name,
          vvd: vvdFile?.bytes,
          vtx: vtxFile?.bytes,
          phy: phyFile?.bytes,
        });

        if (parsedLuaInfo) {
          if (
            parsedLuaInfo.skinOverride !== undefined &&
            parsedLuaInfo.skinOverride < parsed.skinFamilies.length
          ) {
            parsed.activeSkinIndex = parsedLuaInfo.skinOverride;
          }
          if (parsedLuaInfo.bodygroupOverrides.length > 0) {
            parsed = {
              ...parsed,
              bodygroups: parsed.bodygroups.map((bg) => {
                const ov = parsedLuaInfo!.bodygroupOverrides.find((o) => o.index === bg.index);
                if (ov && ov.value < bg.options.length) {
                  return { ...bg, activeIndex: ov.value };
                }
                return bg;
              }),
            };
          }
        }

        const newMats = buildMaterialsFromBundle(parsed, vmtFiles, vtfFiles, decoder);
        if (imgFiles.length > 0) {
          await autoMatchTexturesToSlots(newMats, imgFiles);
        }

        if (!parsedLuaInfo?.displayName) {
          const baseNs =
            parsed.cdMaterials[0]?.replace(/^models\//, '').replace(/\/+$/, '') ||
            `player/${parsed.modelName}`;
          nextConfig.modelId = parsed.modelName;
          nextConfig.displayName = parsed.modelName;
          nextConfig.addonTitle = `${parsed.modelName} Addon Paketi`;
          nextConfig.modelNamespace = baseNs;
        }

        if (model || forceMergePrompt) {
          if (model) {
            setPendingMerge({
              incomingModel: parsed,
              incomingMaterials: newMats,
              fileName: mdlFile.name,
            });
            return;
          }
        }

        applyNewMainModel(
          parsed,
          newMats,
          nextConfig,
          mdlFile.name,
          vtfFiles.length,
          luaFiles.length
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'MDL çözümlenemedi.', 'error');
      }
      return;
    }

    if (activeSmds.length > 0) {
      try {
        const ns = exportConfig.modelNamespace.replace(/^models\//, '') || 'player/custom_pm';
        const smdList = activeSmds.map((f) => ({ name: f.name, text: decoder.decode(f.bytes) }));

        let builtModel: ParsedSourceModel;
        if (qcFile) {
          const qcRes = buildModelFromQCAndSMDs(decoder.decode(qcFile.bytes), smdList, ns);
          builtModel = qcRes.model;
          if (qcRes.qcInfo.surfaceProp) nextConfig.qcSurfaceProp = qcRes.qcInfo.surfaceProp;
          if (qcRes.qcInfo.animPreset) nextConfig.qcAnimPreset = qcRes.qcInfo.animPreset;
          if (qcRes.qcInfo.scale) nextConfig.hogwartsModelScale = qcRes.qcInfo.scale;
          if (qcRes.qcInfo.cdMaterials[0]) {
            nextConfig.modelNamespace = qcRes.qcInfo.cdMaterials[0]
              .replace(/^models\//i, '')
              .replace(/\/+$/, '');
          }
        } else {
          builtModel = buildModelFromSMDFiles(smdList, ns).model;
        }

        const newMats = buildMaterialsFromBundle(builtModel, vmtFiles, vtfFiles, decoder);
        if (imgFiles.length > 0 || vtfFiles.length > 0) {
          await autoMatchTexturesToSlots(newMats, [...vtfFiles, ...imgFiles]);
        }

        if (!model) {
          nextConfig.modelId = builtModel.modelName.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
          nextConfig.displayName = builtModel.modelName;
          nextConfig.addonTitle = `${builtModel.modelName} Addon Paketi`;
          applyNewMainModel(
            builtModel,
            newMats,
            nextConfig,
            qcFile?.name || activeSmds[0].name,
            vtfFiles.length,
            luaFiles.length
          );
          return;
        }

        if (
          forceMergePrompt ||
          builtModel.meshes.length > 1 ||
          activeSmds.length > 1 ||
          builtModel.bones.length > 4
        ) {
          setPendingMerge({
            incomingModel: builtModel,
            incomingMaterials: newMats,
            fileName: qcFile?.name || activeSmds[0].name,
          });
          return;
        }

        const subset = activeSmds.map((f) => {
          const copy = new Uint8Array(f.bytes.length);
          copy.set(f.bytes);
          return new File([copy.buffer], f.name);
        });
        const extras = [...vmtFiles, ...vtfFiles, ...imgFiles].map((f) => {
          const copy = new Uint8Array(f.bytes.length);
          copy.set(f.bytes);
          return new File([copy.buffer], f.name);
        });
        await handleImportAccessoryFiles([...subset, ...extras]);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'SMD çözümlenemedi.', 'error');
      }
      return;
    }

    if (sceneMeshFiles.length > 0) {
      try {
        const primary = sceneMeshFiles[0];
        const ns = exportConfig.modelNamespace.replace(/^models\//, '') || 'player/custom_pm';
        const imp = await importScenePackageToModel(primary, vFiles, ns);
        await autoMatchTexturesToSlots(imp.materials, [...vtfFiles, ...imgFiles]);

        if (!model) {
          nextConfig.modelId = imp.model.modelName.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
          nextConfig.displayName = imp.model.modelName;
          nextConfig.addonTitle = `${imp.model.modelName} Addon Paketi`;
          applyNewMainModel(imp.model, imp.materials, nextConfig, primary.name, 0, luaFiles.length);
          return;
        }

        if (forceMergePrompt || imp.model.meshes.length > 1 || imp.model.bones.length > 4) {
          setPendingMerge({
            incomingModel: imp.model,
            incomingMaterials: imp.materials,
            fileName: primary.name,
          });
          return;
        }

        const bestMat = imp.materials.find((m) => Boolean(m.previewDataUrl)) ?? imp.materials[0];
        let linkedMatId: string | undefined;
        if (bestMat) {
          setMaterials((prev) => [...prev, ...imp.materials]);
          linkedMatId = bestMat.id;
        }
        const singlePayload =
          imp.singlePayload ?? payloadFromSourceMesh(imp.model.meshes[0], imp.model.modelName);
        addOrReplaceWithPayload(singlePayload, undefined, undefined, imp.model.bones, linkedMatId);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '3D model dosyası okunamadı.', 'error');
      }
      return;
    }

    if (luaFiles.length > 0) {
      setExportConfig(nextConfig);
      showToast(`${luaFiles.length} Lua dosyasından ayarlar çekildi.`);
    }

    if (vtfFiles.length > 0 || vmtFiles.length > 0 || imgFiles.length > 0) {
      const updated = materials.map((m) => ({ ...m }));
      const ns = exportConfig.modelNamespace.replace(/^models\//, '') || 'player/custom_pm';

      for (const vmt of vmtFiles) {
        const text = decoder.decode(vmt.bytes);
        const base = vmt.name.replace(/\.vmt$/i, '');
        const parsedVmt = parseVMT(text, base);
        const idx = updated.findIndex(
          (m) => normalizeTexLookupKey(m.name) === normalizeTexLookupKey(base)
        );
        if (idx >= 0) {
          updated[idx] = { ...updated[idx], ...parsedVmt };
        } else {
          const slot = makeBlankMaterialSlot(base, ns, 'vmt');
          Object.assign(slot, parsedVmt);
          updated.push(slot);
        }
      }

      const { updatedCount } = await autoMatchTexturesToSlots(updated, [...vtfFiles, ...imgFiles]);
      if (updatedCount === 0 && (vtfFiles.length > 0 || imgFiles.length > 0)) {
        for (const vtf of vtfFiles) {
          try {
            const decoded = decodeVTF(vtf.bytes);
            const slot = makeBlankMaterialSlot(vtf.name.replace(/\.vtf$/i, ''), ns, 'vtf');
            slot.previewDataUrl = decoded.dataUrl;
            slot.vtfBuffer = vtf.bytes;
            slot.sourceWidth = decoded.width;
            slot.sourceHeight = decoded.height;
            slot.sourceFormat = `VTF v${decoded.version} (${decoded.formatName})`;
            updated.push(slot);
          } catch {
            // ignore
          }
        }
        for (const img of imgFiles) {
          const url =
            (await bytesToImageDataUrl(img.bytes, img.name)) ??
            (await bytesToDataUrl(img.bytes, img.name));
          const slot = makeBlankMaterialSlot(img.name.replace(/\.[^.]+$/, ''), ns, 'img');
          slot.previewDataUrl = url;
          slot.sourceFormat = `${img.name} -> VTF RGBA8888`;
          updated.push(slot);
        }
      }

      setMaterials(updated);
      showToast(
        updatedCount > 0
          ? `${updatedCount} materyal dokusu isimlere göre otomatik eşleştirildi.`
          : 'Doku / materyal dosyaları eklendi.'
      );
    }
  };

  const handleImportFileList = async (fileList: FileList) => {
    const vFiles = await collectFileList(fileList);
    await processVirtualFiles(vFiles);
  };

  const handleImportFromAnotherAddon = async (fileList: FileList) => {
    const vFiles = await collectFileList(fileList);
    await processVirtualFiles(vFiles, true);
  };

  const handleDropDataTransfer = async (dt: DataTransfer) => {
    const vFiles = await collectDroppedItems(dt);
    await processVirtualFiles(vFiles);
  };

  const handleConfirmMergeParts = (options: MergeTransferOptions) => {
    if (!pendingMerge || !model) return;
    const { incomingModel, incomingMaterials, fileName } = pendingMerge;

    const nextMaterials = [...materials];
    const incomingMatIdMap = new Map<number, string>();
    const incomingMatIndexMap = new Map<number, number>();

    incomingMaterials.forEach((im, idx) => {
      const existingIdx = nextMaterials.findIndex(
        (m) => m.name.toLowerCase() === im.name.toLowerCase()
      );
      if (existingIdx >= 0) {
        incomingMatIdMap.set(idx, nextMaterials[existingIdx].id);
        incomingMatIndexMap.set(idx, existingIdx);
      } else {
        const newIdx = nextMaterials.length;
        nextMaterials.push(im);
        incomingMatIdMap.set(idx, im.id);
        incomingMatIndexMap.set(idx, newIdx);
      }
    });
    setMaterials(nextMaterials);

    const replaceTarget = options.replaceTargetMeshId
      ? model.meshes.find((m) => m.id === options.replaceTargetMeshId)
      : undefined;

    let workingMeshes = [...model.meshes];
    let workingBodygroups = [...model.bodygroups];

    if (replaceTarget) {
      const removedKey = replaceTarget.name;
      workingMeshes = workingMeshes.filter((m) => m.id !== replaceTarget.id);
      workingBodygroups = workingBodygroups.map((bg) => ({
        ...bg,
        options: bg.options.map((opt) => ({
          ...opt,
          meshKeys: opt.meshKeys.filter((k) => k !== removedKey),
        })),
      }));
    }

    const selectedIncomingMeshes = options.selectedMeshIds
      .map((id) => incomingModel.meshes.find((m) => m.id === id))
      .filter((m): m is ParsedSourceMesh => Boolean(m));

    if (options.transferMode === 'outfit_set') {
      const workingModelSnapshot: ParsedSourceModel = {
        ...model,
        meshes: workingMeshes,
        bodygroups: workingBodygroups,
      };

      const transferredMeshes = transferOutfitMeshesToCharacter(
        selectedIncomingMeshes,
        incomingModel,
        workingModelSnapshot,
        options.boneMapping,
        incomingMatIndexMap,
        {
          autoFitProportions: options.autoAlign,
          skinTransferMode: options.skinTransferMode,
          inflateOffset: options.inflateMm / 1000,
          hideCoveredBodyTriangles: options.hideCoveredBody,
          targetBodygroupName: options.targetBodygroupName,
        }
      );

      if (options.hideCoveredBody && transferredMeshes.length > 0) {
        const hiddenMap = computeHiddenBodyTrianglesForOutfits(
          workingMeshes,
          transferredMeshes,
          0.018
        );
        workingMeshes = workingMeshes.map((m) =>
          hiddenMap.has(m.id) ? { ...m, hiddenTriangles: hiddenMap.get(m.id) } : m
        );
      }

      const groupName = options.targetBodygroupName || 'Kıyafet';
      const optLabel =
        transferredMeshes.length === 1
          ? transferredMeshes[0].bodypartName
          : fileName.replace(/\.[^.]+$/, '') || 'Kıyafet Seti';
      const newMeshKeys = transferredMeshes.map((m) => m.name);

      const existingGrpIdx = workingBodygroups.findIndex(
        (bg) => bg.name.toLowerCase() === groupName.toLowerCase()
      );
      if (existingGrpIdx >= 0) {
        const grp = workingBodygroups[existingGrpIdx];
        const nextOptIdx = grp.options.length;
        workingBodygroups[existingGrpIdx] = {
          ...grp,
          activeIndex: nextOptIdx,
          options: [
            ...grp.options,
            {
              index: nextOptIdx,
              name: optLabel,
              isBlank: false,
              meshKeys: newMeshKeys,
              triangleCount: transferredMeshes.reduce(
                (s, m) => s + Math.floor(m.indices.length / 3),
                0
              ),
              vertexCount: transferredMeshes.reduce(
                (s, m) => s + Math.floor(m.positions.length / 3),
                0
              ),
            },
          ],
        };
      } else {
        workingBodygroups.push({
          id: `bg_outfit_${Date.now()}`,
          index: workingBodygroups.length,
          name: groupName,
          activeIndex: 1,
          options: [
            {
              index: 0,
              name: 'Yok (Blank)',
              isBlank: true,
              meshKeys: [],
              triangleCount: 0,
              vertexCount: 0,
            },
            {
              index: 1,
              name: optLabel,
              isBlank: false,
              meshKeys: newMeshKeys,
              triangleCount: transferredMeshes.reduce(
                (s, m) => s + Math.floor(m.indices.length / 3),
                0
              ),
              vertexCount: transferredMeshes.reduce(
                (s, m) => s + Math.floor(m.positions.length / 3),
                0
              ),
            },
          ],
        });
      }

      setModel({
        ...model,
        meshes: [...workingMeshes, ...transferredMeshes],
        bodygroups: workingBodygroups,
      });

      if (transferredMeshes[0]) {
        setSelection({ kind: 'mesh', id: transferredMeshes[0].id });
      }
      setPendingMerge(null);
      showToast(
        `${transferredMeshes.length} kıyafet parçası kemik ağırlıklarıyla "${groupName}" seçicisine aktarıldı!`
      );
      return;
    }

    // Rigid prop transfer fallback
    if (replaceTarget) {
      setModel({
        ...model,
        meshes: workingMeshes,
        bodygroups: workingBodygroups,
      });
    }

    const newAttachments: AttachmentItem[] = [];
    for (const srcMesh of selectedIncomingMeshes) {
      const payload = payloadFromSourceMesh(srcMesh, srcMesh.bodypartName);
      const placement = options.autoAlign
        ? computeAutoPlacement(
            payload,
            model.bones,
            selectedBoneName,
            replaceTarget,
            model,
            incomingModel.bones
          )
        : {
            targetBoneName: selectedBoneName,
            position: [0, 0, 0] as [number, number, number],
            rotation: [0, 0, 0] as [number, number, number],
            scale: [1, 1, 1] as [number, number, number],
            suggestedBodygroupName: options.targetBodygroupName,
            note: 'Orijinal konumda aktarıldı.',
          };

      newAttachments.push({
        id: `merged_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: srcMesh.bodypartName,
        targetBoneName: placement.targetBoneName,
        position: placement.position,
        rotation: placement.rotation,
        scale: placement.scale,
        visible: true,
        color: '#ffffff',
        roughness: 0.65,
        metalness: 0.1,
        materialId: incomingMatIdMap.get(srcMesh.materialIndex),
        customMeshData: payload,
        qcMode: 'bodygroup',
        targetBodygroupName: options.targetBodygroupName,
        autoAlignedNote: placement.note,
      });
    }

    setAttachments((prev) => [...prev, ...newAttachments]);
    if (newAttachments[0]) {
      setSelection({ kind: 'attachment', id: newAttachments[0].id });
    }
    setPendingMerge(null);
    showToast(`${newAttachments.length} aksesuar/parça karaktere eklendi.`);
  };

  const decodeUploadedTextureFile = async (
    file: File
  ): Promise<{ dataUrl: string; vtfBuffer?: Uint8Array; width?: number; height?: number; formatLabel: string }> => {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.vtf')) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const decoded = decodeVTF(buf);
      return {
        dataUrl: decoded.dataUrl,
        vtfBuffer: buf,
        width: decoded.width,
        height: decoded.height,
        formatLabel: `VTF v${decoded.version} (${decoded.formatName})`,
      };
    }
    if (lower.endsWith('.tga')) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const dataUrl = await bytesToImageDataUrl(buf, file.name);
      if (!dataUrl) throw new Error('TGA dosyası çözümlenemedi.');
      return { dataUrl, formatLabel: 'TGA -> VTF RGBA8888' };
    }
    const dataUrl = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
    return { dataUrl, formatLabel: 'PNG/JPG -> VTF RGBA8888' };
  };

  const handleUploadMaterialTexture = async (matId: string, file: File) => {
    try {
      const res = await decodeUploadedTextureFile(file);
      setMaterials((prev) =>
        prev.map((m) =>
          m.id === matId
            ? {
                ...m,
                previewDataUrl: res.dataUrl,
                vtfBuffer: res.vtfBuffer,
                sourceWidth: res.width ?? m.sourceWidth,
                sourceHeight: res.height ?? m.sourceHeight,
                sourceFormat: res.formatLabel,
              }
            : m
        )
      );
      showToast(`${file.name} ana doku olarak uygulandı.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Doku yüklenemedi.', 'error');
    }
  };

  const handleUploadMaterialAuxMap = async (
    matId: string,
    kind: 'bumpmap' | 'phong' | 'selfillum' | 'detail',
    file: File
  ) => {
    try {
      const res = await decodeUploadedTextureFile(file);
      setMaterials((prev) =>
        prev.map((m) => {
          if (m.id !== matId) return m;
          if (kind === 'bumpmap') {
            return { ...m, bumpmapDataUrl: res.dataUrl, bumpmapVtfBuffer: res.vtfBuffer };
          }
          if (kind === 'phong') {
            return {
              ...m,
              phong: true,
              phongMaskDataUrl: res.dataUrl,
              phongMaskVtfBuffer: res.vtfBuffer,
            };
          }
          if (kind === 'selfillum') {
            return {
              ...m,
              selfillum: true,
              selfIllumDataUrl: res.dataUrl,
              selfIllumVtfBuffer: res.vtfBuffer,
            };
          }
          return {
            ...m,
            detailDataUrl: res.dataUrl,
            detailVtfBuffer: res.vtfBuffer,
            detailScale: m.detailScale ?? 4,
          };
        })
      );
      showToast(`${file.name} (${kind}) haritası eklendi.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Harita yüklenemedi.', 'error');
    }
  };

  const handleAddMaterialSlot = () => {
    const ns = exportConfig.modelNamespace.replace(/^models\//, '') || 'player/custom_pm';
    const slot = makeBlankMaterialSlot(`custom_mat_${materials.length + 1}`, ns, 'custom');
    setMaterials((prev) => [...prev, slot]);
    setFocusedMaterialId(slot.id);
    showToast(`Yeni materyal yuvası oluşturuldu: ${slot.name}`);
  };

  const handleDuplicateMaterialSlot = (id: string) => {
    const src = materials.find((m) => m.id === id);
    if (!src) return;
    const copy: MaterialSlot = {
      ...src,
      id: `mat_copy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name}_kopya`,
    };
    setMaterials((prev) => [...prev, copy]);
    setFocusedMaterialId(copy.id);
    showToast(`Materyal çoğaltıldı: ${copy.name}`);
  };

  const handleDeleteMaterialSlot = (id: string) => {
    if (materials.length <= 1) return;
    const delIdx = materials.findIndex((m) => m.id === id);
    if (delIdx < 0) return;

    setMaterials((prev) => prev.filter((m) => m.id !== id));
    setAttachments((prev) =>
      prev.map((a) => (a.materialId === id ? { ...a, materialId: undefined } : a))
    );
    setModel((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        meshes: prev.meshes.map((m) => {
          if (m.materialIndex === delIdx) return { ...m, materialIndex: 0 };
          if (m.materialIndex > delIdx) return { ...m, materialIndex: m.materialIndex - 1 };
          return m;
        }),
      };
    });
    showToast('Materyal yuvası silindi.');
  };

  const handleOpenMaterialEditor = (matId: string) => {
    setFocusedMaterialId(matId);
    if (activeTab !== 'paint') {
      setActiveTab('materials');
    }
  };

  const handleCreateMaterialForAttachment = (attachmentId: string) => {
    const item = attachments.find((a) => a.id === attachmentId);
    if (!item) return;
    const ns = exportConfig.modelNamespace.replace(/^models\//, '') || 'player/custom_pm';
    const clean = item.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'part_mat';
    const slot = makeBlankMaterialSlot(clean, ns, 'part_mat');
    slot.color2 = item.color;
    slot.roughness = item.roughness;
    slot.metalness = item.metalness;
    slot.tintIntensity = item.color.toLowerCase() !== '#ffffff' ? 1 : 0;

    setMaterials((prev) => [...prev, slot]);
    setAttachments((prev) =>
      prev.map((a) => (a.id === attachmentId ? { ...a, materialId: slot.id } : a))
    );
    setFocusedMaterialId(slot.id);
    setActiveTab('materials');
    showToast(`${item.name} için yeni materyal oluşturuldu.`);
  };

  const handleAutoMatchMaterials = () => {
    let matchedCount = 0;

    // 1. Link unlinked attachments to matching material slots by name
    setAttachments((prev) =>
      prev.map((att) => {
        if (att.materialId) return att;
        const attKey = normalizeTexLookupKey(att.name);
        const match =
          materials.find((m) => normalizeTexLookupKey(m.name) === attKey) ??
          materials.find((m) => normalizeTexLookupKey(m.name).includes(attKey)) ??
          materials.find((m) => attKey.includes(normalizeTexLookupKey(m.name)));
        if (match) {
          matchedCount++;
          return { ...att, materialId: match.id, color: '#ffffff' };
        }
        return att;
      })
    );

    // 2. Match character mesh materialIndex against materials & fill empty slots from sibling textures
    const nextMats = materials.map((m) => ({ ...m }));
    for (const slot of nextMats) {
      if (slot.previewDataUrl) continue;
      const key = normalizeTexLookupKey(slot.name);
      const sibling = nextMats.find(
        (other) =>
          other.id !== slot.id &&
          Boolean(other.previewDataUrl) &&
          (normalizeTexLookupKey(other.name) === key ||
            normalizeTexLookupKey(other.name).includes(key) ||
            key.includes(normalizeTexLookupKey(other.name)))
      );
      if (sibling) {
        slot.previewDataUrl = sibling.previewDataUrl;
        slot.vtfBuffer = sibling.vtfBuffer;
        slot.sourceFormat = sibling.sourceFormat;
        matchedCount++;
      }
    }

    if (model) {
      const updatedMeshes = model.meshes.map((mesh) => {
        const currentSlot = nextMats[mesh.materialIndex];
        if (currentSlot?.previewDataUrl) return mesh;
        const meshKey = normalizeTexLookupKey(mesh.bodypartName || mesh.name);
        const betterIdx = nextMats.findIndex(
          (m) =>
            Boolean(m.previewDataUrl) &&
            (normalizeTexLookupKey(m.name) === meshKey ||
              meshKey.includes(normalizeTexLookupKey(m.name)) ||
              normalizeTexLookupKey(m.name).includes(meshKey))
        );
        if (betterIdx >= 0 && betterIdx !== mesh.materialIndex) {
          matchedCount++;
          return { ...mesh, materialIndex: betterIdx };
        }
        return mesh;
      });
      setModel((prev) => (prev ? { ...prev, meshes: updatedMeshes } : null));
    }

    setMaterials(nextMats);
    if (matchedCount > 0) {
      showToast(`${matchedCount} parça/materyal bağlantısı otomatik eşleştirildi.`);
    } else {
      setActiveTab('materials');
      showToast('Otomatik atanacak yeni eşleşme bulunamadı; "Oto Doku Ata" ile doku dosyaları seçebilirsin.');
    }
  };

  const handleAutoMatchTexturesFromFiles = async (fileList: FileList) => {
    const vFiles = await collectFileList(fileList);
    const nextMats = materials.map((m) => ({ ...m }));
    const { updatedCount } = await autoMatchTexturesToSlots(nextMats, vFiles);
    setMaterials(nextMats);
    if (updatedCount > 0) {
      showToast(`${updatedCount} doku/normal/maske haritası yuvalara otomatik atandı.`);
    } else {
      showToast('Seçilen dosyalar mevcut materyal isimleriyle eşleşmedi.', 'error');
    }
  };

  const handleFixQcIssue = (action: QcFixAction) => {
    if (action === 'attach_valvebiped') {
      handleAttachValveBipedSkeleton();
    } else if (action === 'open_bone_mapper') {
      setBoneMapperOpen(true);
    } else if (action === 'auto_match_materials') {
      handleAutoMatchMaterials();
    } else if (action === 'disable_stale_mdl') {
      setExportConfig((prev) => ({ ...prev, qcIncludeOriginalMdlBinaries: false }));
      showToast('Eski .mdl ikili dosyaları kapatıldı; source_compile/.qc derlenecek.');
    } else if (action === 'hide_covered_body') {
      handleAutoHideCoveredBody();
    }
  };

  const handleUpdateAttachmentTransform = useCallback(
    (
      id: string,
      position: [number, number, number],
      rotation: [number, number, number],
      scale: [number, number, number]
    ) => {
      setAttachments((prev) =>
        prev.map((item) => (item.id === id ? { ...item, position, rotation, scale } : item))
      );
    },
    []
  );

  const handleOptimizeTextures = useCallback(async () => {
    if (materials.length === 0) {
      showToast('Optimize edilecek materyal bulunamadı.');
      return;
    }
    const { optimized, changedCount } = await optimizeMaterialSlotsForSource(materials, 1024);
    setMaterials(optimized);
    if (changedCount > 0) {
      showToast(`${changedCount} doku Güç-2 (Maks 1024px) standardına optimize edildi.`);
    } else {
      showToast('Tüm dokular zaten Source Güç-2 standardında.');
    }
  }, [materials, showToast]);

  const handlePurgeHiddenMeshes = useCallback(() => {
    if (!model) return;
    const hiddenMeshes = model.meshes.filter((m) => m.visible === false);
    if (hiddenMeshes.length === 0) {
      showToast('Temizlenecek gizli alt parça yok.');
      return;
    }
    const hiddenIds = new Set(hiddenMeshes.map((m) => m.id));
    const hiddenKeys = new Set(hiddenMeshes.map((m) => m.name));
    setModel((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        meshes: prev.meshes.filter((m) => !hiddenIds.has(m.id)),
        bodygroups: prev.bodygroups.map((bg) => ({
          ...bg,
          options: bg.options.map((opt) => ({
            ...opt,
            meshKeys: opt.meshKeys.filter((k) => !hiddenKeys.has(k)),
          })),
        })),
      };
    });
    if (selection?.kind === 'mesh' && hiddenIds.has(selection.id)) {
      setSelection(null);
    }
    showToast(`${hiddenMeshes.length} gizli alt parça temizlendi.`);
  }, [model, selection, showToast]);

  const activePaintMatId = focusedMaterialId ?? materials[0]?.id ?? '';
  const canUndoPaint = Boolean(activePaintMatId && paintUndoMap[activePaintMatId]?.length);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#08080A] text-[#F3EFE6]">
      <input
        ref={globalFileInputRef}
        type="file"
        multiple
        accept=".mdl,.vvd,.vtx,.phy,.vtf,.vmt,.lua,.smd,.fbx,.glb,.gltf,.obj,.dae,.mtl,.png,.jpg,.jpeg,.webp,.tga,.zip"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleImportFileList(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={globalFolderInputRef}
        type="file"
        webkitdirectory=""
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleImportFileList(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Top Bar Contract: 3 zones */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-[#26262E] bg-[#0D0D10] px-6">
        <span className="font-display text-base font-bold tracking-tight text-[#F3EFE6] whitespace-nowrap shrink-0">
          GMod Model Forge
        </span>

        <nav className="flex items-center gap-6 text-sm font-medium">
          {(
            [
              ['parts', 'Parçalar & Uyum'],
              ['paint', 'Doku & Boyama'],
              ['materials', 'Materyal & VMT'],
              ['rig_qc', 'İskelet & QC'],
              ['render', 'Stüdyo Render'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`border-b-2 py-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === id
                  ? 'border-[#F3EFE6] text-[#F3EFE6]'
                  : 'border-transparent text-[#9A9890] hover:text-[#F3EFE6]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <button
          type="button"
          disabled={!model}
          onClick={() => setExportModalOpen(true)}
          className="flex items-center gap-2 rounded-lg bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#08080A] transition-colors hover:bg-[#DFD9CC] disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          <Package className="h-3.5 w-3.5" />
          <span>Addon Paketle</span>
        </button>
      </header>

      {/* Main Studio Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {outlinerOpen && (
          <OutlinerSidebar
            model={model}
            selectedBoneName={selectedBoneName}
            onSelectBone={(boneName) => {
              setSelectedBoneName(boneName);
              showToast(`Hedef kemik: ${boneName}`);
            }}
            onChangeBodygroupOption={handleChangeBodygroupOption}
            onChangeSkin={handleChangeSkin}
            onRandomizeWardrobe={handleRandomizeWardrobe}
            onImportFiles={handleImportFileList}
            onAttachValveBipedSkeleton={handleAttachValveBipedSkeleton}
            onClearScene={handleClearScene}
          />
        )}

        <main className="relative flex-1 min-w-0">
          <Viewport3D
            ref={viewportRef}
            model={model}
            materials={materials}
            attachments={attachments}
            selection={selection}
            selectedBoneName={selectedBoneName}
            modelScale={exportConfig.hogwartsModelScale}
            modelYawOffset={modelYawOffset}
            showSkeleton={showSkeleton}
            showWireframe={showWireframe}
            gizmoMode={gizmoMode}
            toolMode={toolMode}
            posePreset={posePreset}
            brushSettings={brushSettings}
            cameraPreset={cameraPreset}
            cameraTrigger={cameraTrigger}
            focusTrigger={focusTrigger}
            studioSettings={studioSettings}
            previewStudioMode={activeTab === 'render'}
            onSelectTarget={setSelection}
            onSelectBone={setSelectedBoneName}
            onUpdateAttachmentTransform={handleUpdateAttachmentTransform}
            onUpdateMeshTransform={handleUpdateMeshTransform}
            onPaintStrokeOnMaterial={handlePaintStrokeOnMaterial}
            onStampDecalAtUV={handleStampDecalAtUV}
            onEraseTrianglesAtPoint={handleEraseTrianglesAtPoint}
            onSculptMeshAtPoint={handleSculptMeshAtPoint}
            onDropDataTransfer={handleDropDataTransfer}
            onRequestUploadFiles={() => globalFileInputRef.current?.click()}
            onRequestUploadFolder={() => globalFolderInputRef.current?.click()}
          />

          <div className="pointer-events-none absolute left-4 top-4 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setOutlinerOpen((v) => !v)}
              className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-lg border border-[#26262E] bg-[#0D0D10] text-[#C8C3B8] transition-colors hover:border-[#F3EFE6]/50 hover:text-[#F3EFE6]"
              title={outlinerOpen ? 'Sol Paneli Gizle' : 'Sol Paneli Aç'}
            >
              {outlinerOpen ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
            </button>
            {model && (
              <div className="rounded-lg border border-[#26262E] bg-[#0D0D10] px-3 py-1.5 text-xs text-[#C8C3B8]">
                <span>Aktif Kemik: </span>
                <span className="font-mono text-[#DFD9CC]">
                  {selectedBoneName.replace('ValveBiped.Bip01_', '')}
                </span>
              </div>
            )}
          </div>

          {toast && (
            <div
              className={`pointer-events-none absolute right-4 top-4 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg ${
                toast.tone === 'error'
                  ? 'border-rose-500/40 bg-[#180E11] text-rose-200'
                  : 'border-[#F3EFE6]/35 bg-[#0D0D10] text-[#F3EFE6]'
              }`}
            >
              {toast.text}
            </div>
          )}

          {/* Collapsible Bottom Control Dock */}
          <div className="pointer-events-none absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-col items-center">
            <button
              type="button"
              onClick={() => setDockCollapsed((v) => !v)}
              className="pointer-events-auto mb-1.5 flex items-center gap-1 rounded-md border border-[#26262E] bg-[#0D0D10] px-2.5 py-1 text-[11px] font-medium text-[#9A9890] hover:text-[#F3EFE6] whitespace-nowrap"
            >
              {dockCollapsed ? (
                <>
                  <ChevronUp className="h-3 w-3" />
                  <span>Sahne Araçları</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" />
                  <span>Gizle</span>
                </>
              )}
            </button>

            {!dockCollapsed && (
              <div className="pointer-events-auto flex max-w-[92vw] flex-wrap items-center justify-center gap-2 rounded-xl border border-[#26262E] bg-[#0D0D10] px-3 py-2 shadow-xl">
                {/* Active Viewport Tool Switcher */}
                <div className="flex items-center gap-1 border-r border-[#26262E] pr-2.5">
                  {(
                    [
                      ['gizmo', MousePointer, 'Seç'],
                      ['paint', Brush, '3D Boya'],
                      ['decal', Stamp, 'Dövme Bas'],
                      ['erase_tri', Eraser, 'Üçgen Sil'],
                      ['sculpt_inflate', Expand, 'Şişir'],
                    ] as const
                  ).map(([mode, Icon, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setToolMode(mode)}
                      className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        toolMode === mode
                          ? mode === 'erase_tri'
                            ? 'bg-rose-500 text-white'
                            : 'bg-[#F3EFE6] text-[#08080A]'
                          : 'text-[#C8C3B8] hover:bg-[#1C1C22] hover:text-[#F3EFE6]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {/* Transform Gizmo Modes when in gizmo mode */}
                {toolMode === 'gizmo' && (
                  <div className="flex items-center gap-1 border-r border-[#26262E] pr-2.5">
                    {(
                      [
                        ['translate', Move, 'Taşı (W)'],
                        ['rotate', RotateCw, 'Döndür (E)'],
                        ['scale', Scale, 'Ölçek (R)'],
                      ] as const
                    ).map(([mode, Icon, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setGizmoMode(mode)}
                        className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          gizmoMode === mode
                            ? 'border border-[#F3EFE6] bg-[#1C1C22] text-[#F3EFE6]'
                            : 'text-[#9A9890] hover:bg-[#1C1C22] hover:text-[#F3EFE6]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Pose & Motion Clipping Test */}
                {model && model.bones.length > 0 && (
                  <div className="flex items-center gap-1 border-r border-[#26262E] pr-2.5">
                    <PersonStanding className="mr-0.5 h-3.5 w-3.5 text-[#DFD9CC]" />
                    <select
                      value={posePreset}
                      onChange={(e) => setPosePreset(e.target.value as PosePreset)}
                      className="rounded-md border border-[#26262E] bg-[#08080A] px-2 py-1 text-xs text-[#F3EFE6] outline-none focus:border-[#F3EFE6]"
                      title="İskelet Poz ve Hareket Testi (Çakışma Kontrolü)"
                    >
                      <option value="bind">Poz: Orijinal (Bind)</option>
                      <option value="tpose">Poz: T-Pose</option>
                      <option value="apose">Poz: A-Pose</option>
                      <option value="arms_up">Poz: Kollar Yukarı</option>
                      <option value="crouch">Poz: Çömelme (Crouch)</option>
                      <option value="walk">Anim: Yürüme Döngüsü</option>
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-1 border-r border-[#26262E] pr-2.5">
                  <button
                    type="button"
                    onClick={() => setShowSkeleton((v) => !v)}
                    className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      showSkeleton
                        ? 'border border-[#F3EFE6]/50 bg-[#1C1C22] text-[#F3EFE6]'
                        : 'text-[#9A9890] hover:bg-[#1C1C22] hover:text-[#F3EFE6]'
                    }`}
                  >
                    <Bone className="h-3.5 w-3.5" />
                    <span>İskelet</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWireframe((v) => !v)}
                    className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      showWireframe
                        ? 'border border-[#F3EFE6]/50 bg-[#1C1C22] text-[#F3EFE6]'
                        : 'text-[#9A9890] hover:bg-[#1C1C22] hover:text-[#F3EFE6]'
                    }`}
                  >
                    <Grid3x3 className="h-3.5 w-3.5" />
                    <span>Tel</span>
                  </button>
                  {model && (
                    <button
                      type="button"
                      onClick={() => setModelYawOffset((v) => (v + 90) % 360)}
                      className="flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-[#C8C3B8] transition-colors hover:bg-[#1C1C22] hover:text-[#F3EFE6] whitespace-nowrap"
                      title="Ana modeli 90° döndür"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>+90°</span>
                    </button>
                  )}
                  {(meshMaskUndoStack.length > 0 || canUndoPaint) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (toolMode === 'paint' || activeTab === 'paint') {
                          if (activePaintMatId) handleUndoPaint(activePaintMatId);
                        } else {
                          handleUndoMeshMask();
                        }
                      }}
                      className="flex items-center gap-1 rounded-md border border-[#26262E] bg-[#141418] px-2 py-1 text-xs text-[#F3EFE6] hover:border-[#F3EFE6]/50 whitespace-nowrap"
                      title="Geri Al (Ctrl+Z)"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Geri Al</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <Camera className="mr-0.5 h-3.5 w-3.5 text-[#787772]" />
                  {(
                    [
                      ['threequarter', '3/4'],
                      ['front', 'Ön'],
                      ['side', 'Yan'],
                      ['head', 'Kafa'],
                      ['torso', 'Gövde'],
                    ] as const
                  ).map(([preset, label]) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleTriggerCamera(preset)}
                      className="rounded-md px-1.5 py-1 text-xs text-[#C8C3B8] transition-colors hover:bg-[#1C1C22] hover:text-[#F3EFE6] whitespace-nowrap"
                    >
                      {label}
                    </button>
                  ))}
                  {model && (
                    <button
                      type="button"
                      onClick={() => setFocusTrigger((n) => n + 1)}
                      className="ml-0.5 flex items-center gap-1 rounded-md border border-[#F3EFE6]/40 bg-[#141418] px-2 py-1 text-xs text-[#F3EFE6] transition-colors hover:bg-[#1C1C22] whitespace-nowrap"
                      title="Kamerayı yüklü modele/parçaya odakla (F)"
                    >
                      <Maximize2 className="h-3 w-3" />
                      <span>Odakla</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>

        <InspectorPanel
          activeTab={activeTab}
          model={model}
          attachments={attachments}
          selection={selection}
          selectedBoneName={selectedBoneName}
          materials={materials}
          focusedMaterialId={focusedMaterialId}
          exportConfig={exportConfig}
          toolMode={toolMode}
          brushSettings={brushSettings}
          activeStampDataUrl={activeStampDataUrl}
          activeStampName={activeStampName}
          canUndoPaint={canUndoPaint}
          canUndoMeshMask={meshMaskUndoStack.length > 0}
          gpuInfo={gpuInfo}
          studioSettings={studioSettings}
          onUpdateStudioSettings={(patch) =>
            setStudioSettings((prev) => ({ ...prev, ...patch }))
          }
          onCaptureGpuRender={async () => {
            if (!viewportRef.current) return '';
            return viewportRef.current.captureGpuRender(studioSettings);
          }}
          onCaptureContactSheet={async () => {
            if (!viewportRef.current) return '';
            return viewportRef.current.captureContactSheet(studioSettings);
          }}
          onOptimizeTextures={handleOptimizeTextures}
          onPurgeHiddenMeshes={handlePurgeHiddenMeshes}
          onChangeTab={setActiveTab}
          onChangeToolMode={setToolMode}
          onChangeBrush={(patch) => setBrushSettings((prev) => ({ ...prev, ...patch }))}
          onSelectStampAsset={(name, dataUrl) => {
            setActiveStampName(name);
            setActiveStampDataUrl(dataUrl);
          }}
          onCommitPaintCanvas={handleCommitPaintCanvas}
          onUndoPaint={handleUndoPaint}
          onAddDecal={handleAddDecal}
          onUpdateDecal={handleUpdateDecal}
          onRemoveDecal={handleRemoveDecal}
          onUndoMeshMask={handleUndoMeshMask}
          onAutoHideCoveredBody={handleAutoHideCoveredBody}
          onOpenBoneMapper={() => setBoneMapperOpen(true)}
          onAttachValveBipedSkeleton={handleAttachValveBipedSkeleton}
          onUpdateExportConfig={(patch) => setExportConfig((prev) => ({ ...prev, ...patch }))}
          onSelectTarget={setSelection}
          onImportAccessoryFiles={handleImportAccessoryFiles}
          onImportFromAnotherAddon={handleImportFromAnotherAddon}
          onUpdateMesh={handleUpdateMesh}
          onDeleteMesh={handleDeleteMesh}
          onUpdateAttachment={(id, patch) =>
            setAttachments((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
          }
          onAutoAlignAttachment={handleAutoAlignAttachment}
          onPlaceAttachmentAtSlot={handlePlaceAttachmentAtSlot}
          onFlipAttachmentYaw={handleFlipAttachmentYaw}
          onPromoteAttachmentToBodygroup={handlePromoteAttachmentToBodygroup}
          onRemoveAttachment={(id) => {
            setAttachments((prev) => prev.filter((a) => a.id !== id));
            if (selection?.kind === 'attachment' && selection.id === id) setSelection(null);
          }}
          onAddMaterialSlot={handleAddMaterialSlot}
          onDuplicateMaterialSlot={handleDuplicateMaterialSlot}
          onDeleteMaterialSlot={handleDeleteMaterialSlot}
          onUpdateMaterial={(id, patch) =>
            setMaterials((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)))
          }
          onUploadMaterialTexture={handleUploadMaterialTexture}
          onUploadMaterialAuxMap={handleUploadMaterialAuxMap}
          onAutoMatchMaterials={handleAutoMatchMaterials}
          onAutoMatchTexturesFromFiles={handleAutoMatchTexturesFromFiles}
          onFixQcIssue={handleFixQcIssue}
          onOpenMaterialEditor={handleOpenMaterialEditor}
          onCreateMaterialForAttachment={handleCreateMaterialForAttachment}
        />
      </div>

      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        config={exportConfig}
        model={model}
        materials={materials}
        attachments={attachments}
        onUpdateConfig={(patch) => setExportConfig((prev) => ({ ...prev, ...patch }))}
        onFixQcIssue={handleFixQcIssue}
      />

      <ImportMergeModal
        pending={pendingMerge}
        currentMeshes={model?.meshes ?? []}
        targetBones={model?.bones ?? []}
        onClose={() => setPendingMerge(null)}
        onReplaceMainModel={() => {
          if (!pendingMerge) return;
          const { incomingModel, incomingMaterials, fileName } = pendingMerge;
          const baseNs =
            incomingModel.cdMaterials[0]?.replace(/^models\//, '').replace(/\/+$/, '') ||
            `player/${incomingModel.modelName}`;
          applyNewMainModel(
            incomingModel,
            incomingMaterials,
            {
              ...DEFAULT_EXPORT_CONFIG,
              modelId: incomingModel.modelName,
              displayName: incomingModel.modelName,
              addonTitle: `${incomingModel.modelName} Addon Paketi`,
              modelNamespace: baseNs,
            },
            fileName,
            incomingMaterials.filter((m) => Boolean(m.vtfBuffer)).length,
            0
          );
          setPendingMerge(null);
        }}
        onMergeSelectedMeshes={handleConfirmMergeParts}
      />

      <BoneMapperModal
        isOpen={boneMapperOpen}
        model={model}
        onClose={() => setBoneMapperOpen(false)}
        onApplyStandardize={(updated) => {
          setModel(updated);
          setBoneMapperOpen(false);
          showToast('İskelet ve kemik ağırlıkları GMod ValveBiped standardına dönüştürüldü!');
        }}
      />
    </div>
  );
}
