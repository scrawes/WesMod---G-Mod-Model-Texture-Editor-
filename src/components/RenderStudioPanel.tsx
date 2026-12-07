import React, { useMemo, useState } from 'react';
import {
  Aperture,
  BookOpen,
  Camera,
  CheckCircle2,
  Cpu,
  Download,
  Grid2x2,
  Lightbulb,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  GpuDeviceInfo,
  MaterialSlot,
  ParsedSourceModel,
  StudioBackdropMode,
  StudioLightRig,
  StudioRenderSettings,
  StudioResolutionPreset,
  StudioToneMappingMode,
} from '../types/gmod';
import {
  analyzeModelOptimization,
  renderSpawniconVtfFromDataUrl,
  RESOLUTION_MAP,
} from '../source/studioRenderer';
import { slugifySourceName } from '../source/smdCodec';
import { triggerBlobDownload } from '../source/partExporter';

interface RenderStudioPanelProps {
  model: ParsedSourceModel | null;
  materials: MaterialSlot[];
  modelName: string;
  gpuInfo: GpuDeviceInfo;
  settings: StudioRenderSettings;
  onUpdateSettings: (patch: Partial<StudioRenderSettings>) => void;
  onCaptureGpuRender: () => Promise<string>;
  onCaptureContactSheet: () => Promise<string>;
  onOptimizeTextures: () => Promise<void>;
  onPurgeHiddenMeshes: () => void;
}

const RIG_OPTIONS: { id: StudioLightRig; label: string; desc: string }[] = [
  { id: 'three_point', label: '3 Nokta Stüdyo', desc: 'Klasik anahtar, dolgu ve kontur ışığı' },
  { id: 'softbox', label: 'Softbox Vitrin', desc: 'Geniş alan ışıklı yumuşak stüdyo' },
  { id: 'dramatic_rim', label: 'Dramatik Kontur', desc: 'Koyu sinematik kontrast ve sırt ışığı' },
  { id: 'clay_check', label: 'Topoloji Kontrol', desc: 'Mesh kırışıklık & hacim kontrol ışığı' },
];

const BACKDROP_OPTIONS: { id: StudioBackdropMode; label: string; swatch: string }[] = [
  { id: 'obsidian', label: 'Obsidyen Siyah', swatch: '#08080A' },
  { id: 'bone_white', label: 'Kemik Beyazı', swatch: '#EFEBE0' },
  { id: 'cyclorama', label: 'Stüdyo Gri', swatch: '#141418' },
  { id: 'transparent', label: 'Şeffaf PNG', swatch: 'transparent' },
];

export const RenderStudioPanel: React.FC<RenderStudioPanelProps> = ({
  model,
  materials,
  modelName,
  gpuInfo,
  settings,
  onUpdateSettings,
  onCaptureGpuRender,
  onCaptureContactSheet,
  onOptimizeTextures,
  onPurgeHiddenMeshes,
}) => {
  const [rendering, setRendering] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [lastRenderUrl, setLastRenderUrl] = useState<string | null>(null);
  const [lastRenderTitle, setLastRenderTitle] = useState<string>('Stüdyo Render');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const report = useMemo(() => analyzeModelOptimization(model, materials), [model, materials]);

  const cleanSlug = slugifySourceName(modelName || model?.modelName || 'playermodel');

  const handleRenderStill = async () => {
    setRendering(true);
    setRenderError(null);
    try {
      const url = await onCaptureGpuRender();
      setLastRenderUrl(url);
      setLastRenderTitle(RESOLUTION_MAP[settings.resolution].label);
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : 'GPU render alınamadı.');
    } finally {
      setRendering(false);
    }
  };

  const handleRenderSheet = async () => {
    setRendering(true);
    setRenderError(null);
    try {
      const url = await onCaptureContactSheet();
      setLastRenderUrl(url);
      setLastRenderTitle('4 Açılı Turntable Sayfası (1800×1800)');
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : '4 açılı çıktı alınamadı.');
    } finally {
      setRendering(false);
    }
  };

  const handleDownloadLastPng = () => {
    if (!lastRenderUrl) return;
    const a = document.createElement('a');
    a.href = lastRenderUrl;
    a.download = `${cleanSlug}_render_${settings.resolution}.png`;
    a.click();
  };

  const handleDownloadSpawniconVtf = async () => {
    setRendering(true);
    setRenderError(null);
    try {
      const url =
        lastRenderUrl && settings.resolution === 'spawnicon'
          ? lastRenderUrl
          : await onCaptureGpuRender();
      setLastRenderUrl(url);
      setLastRenderTitle('GMod Spawnicon 512×512');
      const { vtfBuffer } = await renderSpawniconVtfFromDataUrl(url);
      const copy = new Uint8Array(vtfBuffer.length);
      copy.set(vtfBuffer);
      triggerBlobDownload(
        new Blob([copy.buffer], { type: 'application/octet-stream' }),
        `${cleanSlug}_spawnicon.vtf`
      );
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : 'Spawnicon VTF oluşturulamadı.');
    } finally {
      setRendering(false);
    }
  };

  const handleRunTextureOpt = async () => {
    setOptimizing(true);
    try {
      await onOptimizeTextures();
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-4 space-y-4">
      {/* GPU Hardware Info Header */}
      <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F3EFE6]">
            <Cpu className="h-3.5 w-3.5 text-[#F3EFE6]" />
            <span>GPU Stüdyo Render Motoru</span>
          </div>
          <span className="font-mono text-[10px] text-[#9A9890]">{gpuInfo.webglVersion}</span>
        </div>
        <div className="truncate font-mono text-[11px] text-[#DFD9CC]" title={gpuInfo.rendererName}>
          {gpuInfo.rendererName}
        </div>
        <div className="flex items-center justify-between text-[10px] text-[#9A9890] tabular-nums">
          <span>
            {gpuInfo.isHardwareGpu ? 'Donanım Hızlandırma Aktif' : 'Yazılım WebGL Modu'}
          </span>
          <span>
            Maks {Math.min(gpuInfo.maxTextureSize, 4096)}px · {gpuInfo.maxAnisotropy}x AF
          </span>
        </div>
      </div>

      {/* Studio Lighting Rig & Live Viewport Sync */}
      <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#F3EFE6]">
            <Lightbulb className="h-3.5 w-3.5 text-[#DFD9CC]" />
            <span>Stüdyo Işık Düzeni</span>
          </span>
          <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#9A9890]">
            <input
              type="checkbox"
              checked={settings.syncViewportLights}
              onChange={(e) => onUpdateSettings({ syncViewportLights: e.target.checked })}
              className="accent-[#F3EFE6]"
            />
            <span>Sahnede Önizle</span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {RIG_OPTIONS.map((rig) => (
            <button
              key={rig.id}
              type="button"
              onClick={() => onUpdateSettings({ lightRig: rig.id })}
              className={`rounded-md border px-2.5 py-2 text-left transition-colors ${
                settings.lightRig === rig.id
                  ? 'border-[#F3EFE6] bg-[#1C1C22] text-[#F3EFE6]'
                  : 'border-[#26262E] bg-[#111114] text-[#9A9890] hover:border-[#3A3A46] hover:text-[#DFD9CC]'
              }`}
              title={rig.desc}
            >
              <div className="text-[11px] font-medium truncate">{rig.label}</div>
              <div className="mt-0.5 text-[9px] text-[#787772] truncate">{rig.desc}</div>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <label className="flex cursor-pointer items-center justify-between rounded border border-[#26262E] bg-[#111114] px-2.5 py-1.5 text-[11px] text-[#DFD9CC]">
            <span>Zemin Gölgesi</span>
            <input
              type="checkbox"
              checked={settings.showFloorShadow}
              onChange={(e) => onUpdateSettings({ showFloorShadow: e.target.checked })}
              className="accent-[#F3EFE6]"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between rounded border border-[#26262E] bg-[#111114] px-2.5 py-1.5 text-[11px] text-[#DFD9CC]">
            <span>360° Turntable</span>
            <input
              type="checkbox"
              checked={settings.turntableSpin}
              onChange={(e) => onUpdateSettings({ turntableSpin: e.target.checked })}
              className="accent-[#F3EFE6]"
            />
          </label>
        </div>
      </div>

      {/* Camera, Backdrop & Tone Mapping */}
      <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F3EFE6]">
          <Sliders className="h-3.5 w-3.5 text-[#DFD9CC]" />
          <span>Arka Plan & Kamera Lensi</span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {BACKDROP_OPTIONS.map((bg) => (
            <button
              key={bg.id}
              type="button"
              onClick={() => onUpdateSettings({ backdrop: bg.id })}
              className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                settings.backdrop === bg.id
                  ? 'border-[#F3EFE6] bg-[#1C1C22] text-[#F3EFE6]'
                  : 'border-[#26262E] bg-[#111114] text-[#9A9890] hover:text-[#DFD9CC]'
              }`}
            >
              <span
                className="h-3 w-3 shrink-0 rounded-sm border border-[#3A3A46]"
                style={{
                  background:
                    bg.swatch === 'transparent'
                      ? 'repeating-conic-gradient(#26262E 0% 25%, #111114 0% 50%) 50% / 8px 8px'
                      : bg.swatch,
                }}
              />
              <span className="truncate">{bg.label}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-[11px]">
          <label className="space-y-1">
            <div className="flex justify-between text-[#9A9890]">
              <span>Lens Açısı (FOV)</span>
              <span className="font-mono text-[#F3EFE6]">{settings.fovDeg}°</span>
            </div>
            <input
              type="range"
              min={24}
              max={68}
              step={1}
              value={settings.fovDeg}
              onChange={(e) => onUpdateSettings({ fovDeg: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="space-y-1">
            <div className="flex justify-between text-[#9A9890]">
              <span>Pozlama</span>
              <span className="font-mono text-[#F3EFE6]">{settings.exposure.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.65}
              max={1.75}
              step={0.05}
              value={settings.exposure}
              onChange={(e) => onUpdateSettings({ exposure: Number(e.target.value) })}
              className="w-full"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div>
            <label className="block text-[10px] text-[#9A9890]">Ton Eşleme (Color)</label>
            <select
              value={settings.toneMapping}
              onChange={(e) =>
                onUpdateSettings({ toneMapping: e.target.value as StudioToneMappingMode })
              }
              className="mt-1 w-full rounded border border-[#26262E] bg-[#111114] px-2 py-1.5 text-xs text-[#F3EFE6] outline-none focus:border-[#F3EFE6]"
            >
              <option value="aces">ACES Filmic (Sinematik)</option>
              <option value="agx">AgX (Doğal Vurgular)</option>
              <option value="neutral">Neutral (Gerçek Renk)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-[#9A9890]">Çözünürlük</label>
            <select
              value={settings.resolution}
              onChange={(e) =>
                onUpdateSettings({ resolution: e.target.value as StudioResolutionPreset })
              }
              className="mt-1 w-full rounded border border-[#26262E] bg-[#111114] px-2 py-1.5 text-xs text-[#F3EFE6] outline-none focus:border-[#F3EFE6]"
            >
              {(Object.keys(RESOLUTION_MAP) as StudioResolutionPreset[]).map((resKey) => (
                <option key={resKey} value={resKey}>
                  {RESOLUTION_MAP[resKey].label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Render Action Triggers */}
      <div className="space-y-2">
        <button
          type="button"
          disabled={!model || rendering}
          onClick={handleRenderStill}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#08080A] transition-colors hover:bg-[#DFD9CC] disabled:opacity-40"
        >
          {rendering ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Aperture className="h-4 w-4" />
          )}
          <span>
            {rendering
              ? 'GPU İşliyor...'
              : `GPU Render Al (${RESOLUTION_MAP[settings.resolution].width}×${RESOLUTION_MAP[settings.resolution].height})`}
          </span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!model || rendering}
            onClick={handleRenderSheet}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[#26262E] bg-[#141418] px-2.5 py-2 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/50 disabled:opacity-40"
          >
            <Grid2x2 className="h-3.5 w-3.5 text-[#DFD9CC]" />
            <span>4 Açılı Turntable</span>
          </button>
          <button
            type="button"
            disabled={!model || rendering}
            onClick={handleDownloadSpawniconVtf}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-[#26262E] bg-[#141418] px-2.5 py-2 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/50 disabled:opacity-40"
            title="Garry's Mod 512×512 spawnicon .vtf olarak indir"
          >
            <Camera className="h-3.5 w-3.5 text-[#DFD9CC]" />
            <span>Spawnicon .VTF</span>
          </button>
        </div>

        {renderError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            {renderError}
          </div>
        )}

        {lastRenderUrl && (
          <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-medium text-[#F3EFE6]">{lastRenderTitle}</span>
              <button
                type="button"
                onClick={handleDownloadLastPng}
                className="flex shrink-0 items-center gap-1 rounded bg-[#F3EFE6] px-2.5 py-1 text-[10px] font-semibold text-[#08080A] hover:bg-[#DFD9CC]"
              >
                <Download className="h-3 w-3" />
                <span>PNG İndir</span>
              </button>
            </div>
            <div
              className="overflow-hidden rounded border border-[#26262E]"
              style={{
                background:
                  settings.backdrop === 'transparent'
                    ? 'repeating-conic-gradient(#1c1c22 0% 25%, #0d0d10 0% 50%) 50% / 12px 12px'
                    : '#08080A',
              }}
            >
              <img
                src={lastRenderUrl}
                alt={lastRenderTitle}
                className="max-h-52 w-full object-contain"
              />
            </div>
          </div>
        )}
      </div>

      {/* Model & Texture Optimizer */}
      <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#F3EFE6]">
            <Zap className="h-3.5 w-3.5 text-[#DFD9CC]" />
            <span>Performans & Source Optimizasyon</span>
          </span>
          <span className="font-mono text-[10px] text-[#9A9890] tabular-nums">
            ~{report.estimatedVramMb} MB VRAM
          </span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9A9890]">Studiomdl Üçgen Bütçesi</span>
            <span
              className={`font-mono tabular-nums ${
                report.studiomdlLimitPct > 95
                  ? 'text-rose-400'
                  : report.studiomdlLimitPct > 75
                    ? 'text-amber-300'
                    : 'text-[#F3EFE6]'
              }`}
            >
              {report.totalTriangles.toLocaleString('tr-TR')} / 65.535 ({report.studiomdlLimitPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C1C22]">
            <div
              className={`h-full transition-all ${
                report.studiomdlLimitPct > 95
                  ? 'bg-rose-400'
                  : report.studiomdlLimitPct > 75
                    ? 'bg-amber-300'
                    : 'bg-[#F3EFE6]'
              }`}
              style={{ width: `${Math.min(100, report.studiomdlLimitPct)}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10px] text-[#9A9890]">
          <div className="rounded border border-[#26262E] bg-[#111114] px-2 py-1.5">
            <div>Büyük / Uyumsuz Doku</div>
            <div className="mt-0.5 font-mono text-xs text-[#F3EFE6]">
              {report.oversizedTextureCount + report.nonPow2TextureCount} yuva
            </div>
          </div>
          <div className="rounded border border-[#26262E] bg-[#111114] px-2 py-1.5">
            <div>Gizli / Pasif Parça</div>
            <div className="mt-0.5 font-mono text-xs text-[#F3EFE6]">
              {report.hiddenMeshCount} mesh
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-1.5">
          <button
            type="button"
            disabled={!model || optimizing}
            onClick={handleRunTextureOpt}
            className="flex items-center justify-center gap-1.5 rounded-md border border-[#26262E] bg-[#141418] px-3 py-1.5 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/50 disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#DFD9CC]" />
            <span>
              {optimizing
                ? 'Dokular Optimize Ediliyor...'
                : 'Dokuları Source Güç-2 Standardına Optimize Et (Max 1024px)'}
            </span>
          </button>
          {report.hiddenMeshCount > 0 && (
            <button
              type="button"
              onClick={onPurgeHiddenMeshes}
              className="flex items-center justify-center gap-1.5 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Gizli {report.hiddenMeshCount} Mesh Parçasını Kalıcı Temizle</span>
            </button>
          )}
          {report.oversizedTextureCount === 0 &&
            report.nonPow2TextureCount === 0 &&
            report.hiddenMeshCount === 0 &&
            model && (
              <div className="flex items-center gap-1.5 rounded border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>Doku boyutları ve mesh bütçesi GMod derlemesi için optimal.</span>
              </div>
            )}
        </div>
      </div>

      {/* Collapsible Studio Workflow Guide & Keyboard Shortcuts */}
      <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3">
        <button
          type="button"
          onClick={() => setGuideOpen((v) => !v)}
          className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#F3EFE6]"
        >
          <span className="flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 text-[#DFD9CC]" />
            <span>Atölye Yönergesi & Kısayollar</span>
          </span>
          <span className="font-mono text-[10px] text-[#9A9890]">
            {guideOpen ? 'Gizle' : 'Aç'}
          </span>
        </button>

        {guideOpen && (
          <div className="mt-2.5 space-y-2.5 border-t border-[#1C1C22] pt-2.5 text-[11px] leading-relaxed text-[#9A9890]">
            <div className="space-y-1">
              <div className="font-medium text-[#F3EFE6]">Önerilen Çalışma Sırası</div>
              <p>1. Ana modeli veya tekil ürünü sürükle; eksik dokular varsa "Oto Materyal Ata" ile bağla.</p>
              <p>2. İkinci paketten kıyafet/maske çekerken alt deriyi gizle veya "3D Üçgen Silgi" ile taşmaları temizle.</p>
              <p>3. "İskelet & QC" sekmesinde hata kontrolünü yeşile çevir; "Stüdyo Render"dan yüksek çözünürlüklü önizleme veya spawnicon al.</p>
            </div>
            <div className="grid grid-cols-2 gap-1.5 border-t border-[#1C1C22] pt-2 font-mono text-[10px]">
              <div className="flex justify-between rounded bg-[#111114] px-2 py-1">
                <span>Taşı / Döndür / Ölçek</span>
                <span className="text-[#F3EFE6]">W / E / R</span>
              </div>
              <div className="flex justify-between rounded bg-[#111114] px-2 py-1">
                <span>Modele Odakla</span>
                <span className="text-[#F3EFE6]">F</span>
              </div>
              <div className="flex justify-between rounded bg-[#111114] px-2 py-1">
                <span>Araçları Gizle</span>
                <span className="text-[#F3EFE6]">H</span>
              </div>
              <div className="flex justify-between rounded bg-[#111114] px-2 py-1">
                <span>Geri Al (Boya/Silgi)</span>
                <span className="text-[#F3EFE6]">Ctrl+Z</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
