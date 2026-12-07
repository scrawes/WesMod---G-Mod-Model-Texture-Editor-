import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bone,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FolderOpen,
  FolderUp,
  Layers,
  Palette,
  Search,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { BodygroupGroup, ParsedSourceModel } from '../types/gmod';

interface OutlinerSidebarProps {
  model: ParsedSourceModel | null;
  selectedBoneName: string;
  onSelectBone: (boneName: string) => void;
  onChangeBodygroupOption: (groupId: string, optionIndex: number) => void;
  onChangeSkin: (skinIndex: number) => void;
  onRandomizeWardrobe: () => void;
  onImportFiles: (files: FileList) => void;
  onAttachValveBipedSkeleton: () => void;
  onClearScene: () => void;
}

export const OutlinerSidebar: React.FC<OutlinerSidebarProps> = ({
  model,
  selectedBoneName,
  onSelectBone,
  onChangeBodygroupOption,
  onChangeSkin,
  onRandomizeWardrobe,
  onImportFiles,
  onAttachValveBipedSkeleton,
  onClearScene,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [boneQuery, setBoneQuery] = useState('');
  const [sectionTab, setSectionTab] = useState<'selector' | 'bones'>('selector');
  const [copiedSetters, setCopiedSetters] = useState(false);

  const filteredBones = useMemo(() => {
    if (!model) return [];
    const q = boneQuery.trim().toLowerCase();
    if (!q) return model.bones;
    return model.bones.filter((b) => b.name.toLowerCase().includes(q));
  }, [model, boneQuery]);

  const totalTris = useMemo(() => {
    if (!model) return 0;
    const activeMeshKeys = new Set<string>();
    const allGroupedKeys = new Set<string>();
    model.bodygroups.forEach((g) => {
      g.options.forEach((o) => o.meshKeys.forEach((k) => allGroupedKeys.add(k)));
      const opt = g.options[g.activeIndex] ?? g.options[0];
      opt?.meshKeys.forEach((k) => activeMeshKeys.add(k));
    });
    return model.meshes
      .filter((m) => {
        if (m.visible === false) return false;
        const baseKey = m.name.replace(/_me_\d+$/, '');
        const isGrouped = allGroupedKeys.has(m.name) || allGroupedKeys.has(baseKey);
        return !isGrouped || activeMeshKeys.has(m.name) || activeMeshKeys.has(baseKey);
      })
      .reduce((sum, m) => sum + Math.floor(m.indices.length / 3), 0);
  }, [model]);

  const handleCopyGModSetters = () => {
    if (!model) return;
    const lines = [
      `-- GMod C-Menu / Spawn Kombinasyon Kodu (${model.modelName})`,
      `ply:SetSkin(${model.activeSkinIndex})`,
      ...model.bodygroups.map(
        (bg) =>
          `ply:SetBodygroup(${bg.index}, ${bg.activeIndex}) -- ${bg.name}: ${bg.options[bg.activeIndex]?.name ?? ''}`
      ),
    ];
    navigator.clipboard?.writeText(lines.join('\n'));
    setCopiedSetters(true);
    setTimeout(() => setCopiedSetters(false), 1600);
  };

  const cycleGroup = (group: BodygroupGroup, delta: number) => {
    const len = group.options.length;
    if (len <= 1) return;
    const next = (group.activeIndex + delta + len) % len;
    onChangeBodygroupOption(group.id, next);
  };

  const cycleSkin = (delta: number) => {
    if (!model) return;
    const len = model.skinFamilies.length;
    if (len <= 1) return;
    const next = (model.activeSkinIndex + delta + len) % len;
    onChangeSkin(next);
  };

  return (
    <aside className="flex h-full w-76 shrink-0 flex-col border-r border-[#26262E] bg-[#0D0D10]">
      <div className="border-b border-[#26262E] p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-[#F3EFE6] truncate">
            {model ? model.modelName : 'Model Yüklenmedi'}
          </h2>
          {model && (
            <button
              type="button"
              onClick={onClearScene}
              title="Sahneyi sıfırla (boşalt)"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#26262E] bg-[#141418] text-[#9A9890] transition-colors hover:border-rose-500/50 hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <p className="mt-1 text-xs text-[#9A9890] tabular-nums">
          {model
            ? `${model.bones.length} kemik · ${totalTris.toLocaleString('tr-TR')} üçgen${model.mdlVersion ? ` · MDL v${model.mdlVersion}` : model.sourceType === 'source_smd' ? ' · SMD' : ' · 3D Model'}`
            : 'ZIP, klasör veya .mdl / .smd / .fbx / .glb / .obj'}
        </p>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".mdl,.vvd,.vtx,.phy,.vtf,.vmt,.lua,.smd,.fbx,.glb,.gltf,.obj,.dae,.mtl,.png,.jpg,.jpeg,.webp,.tga,.zip"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onImportFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          webkitdirectory=""
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onImportFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />

        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#34343F] bg-[#141418] px-2.5 py-2 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/70 whitespace-nowrap"
          >
            <FolderUp className="h-3.5 w-3.5 text-[#DFD9CC] shrink-0" />
            <span>Dosya / ZIP</span>
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#34343F] bg-[#141418] px-2.5 py-2 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/70 whitespace-nowrap"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#DFD9CC] shrink-0" />
            <span>Addon Klasörü</span>
          </button>
        </div>

        {model && model.warnings.length > 0 && (
          <div className="mt-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{model.warnings[0]}</span>
            </div>
          </div>
        )}
      </div>

      {/* Sub-navigation: GMod Seçici vs Kemikler */}
      <div className="grid grid-cols-2 gap-1 border-b border-[#26262E] p-2">
        <button
          type="button"
          onClick={() => setSectionTab('selector')}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            sectionTab === 'selector'
              ? 'bg-[#1C1C22] text-[#F3EFE6]'
              : 'text-[#9A9890] hover:text-[#DFD9CC]'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>GMod Seçici ({model?.bodygroups.length ?? 0})</span>
        </button>
        <button
          type="button"
          onClick={() => setSectionTab('bones')}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            sectionTab === 'bones'
              ? 'bg-[#1C1C22] text-[#F3EFE6]'
              : 'text-[#9A9890] hover:text-[#DFD9CC]'
          }`}
        >
          <Bone className="h-3.5 w-3.5" />
          <span>Kemikler ({model?.bones.length ?? 0})</span>
        </button>
      </div>

      {/* Content List */}
      <div className="flex-1 overflow-y-auto p-3">
        {!model ? (
          <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-4 text-center text-xs leading-relaxed text-[#787772]">
            Model yüklendiğinde içerisindeki tüm <span className="text-[#DFD9CC]">bodygroup</span> seçenekleri, <span className="text-[#DFD9CC]">skin</span> aileleri ve <span className="text-[#DFD9CC]">iskelet kemikleri</span> burada listelenecek.
          </div>
        ) : sectionTab === 'selector' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={onRandomizeWardrobe}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[#26262E] bg-[#141418] px-2.5 py-1.5 text-[11px] font-medium text-[#F3EFE6] transition-colors hover:border-[#F3EFE6]/60 whitespace-nowrap"
              >
                <Shuffle className="h-3 w-3 text-[#DFD9CC]" />
                <span>Rastgele Kombin</span>
              </button>
              <button
                type="button"
                onClick={handleCopyGModSetters}
                className="flex items-center justify-center gap-1 rounded-md border border-[#26262E] bg-[#141418] px-2.5 py-1.5 text-[11px] font-medium text-[#DFD9CC] transition-colors hover:border-[#F3EFE6]/60 whitespace-nowrap"
                title="Seçili Bodygroup/Skin ayarını Lua kodu olarak kopyala"
              >
                {copiedSetters ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>{copiedSetters ? 'Kopyalandı' : 'Lua Al'}</span>
              </button>
            </div>

            {model.skinFamilies.length > 0 && (
              <div className="rounded-lg border border-[#26262E] bg-[#141418] p-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium text-[#F3EFE6]">
                    <Palette className="h-3 w-3 text-[#DFD9CC]" />
                    <span>Skin ($texturegroup)</span>
                  </span>
                  <span className="font-mono text-[10px] text-[#9A9890] tabular-nums">
                    {model.activeSkinIndex + 1} / {model.skinFamilies.length}
                  </span>
                </div>

                <div className="mt-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={model.skinFamilies.length <= 1}
                    onClick={() => cycleSkin(-1)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#26262E] bg-[#0D0D10] text-[#DFD9CC] hover:border-[#F3EFE6]/60 hover:text-[#F3EFE6] disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <select
                    value={model.activeSkinIndex}
                    onChange={(e) => onChangeSkin(parseInt(e.target.value, 10))}
                    className="min-w-0 flex-1 rounded border border-[#26262E] bg-[#08080A] px-2 py-1 text-xs text-[#F3EFE6] focus:border-[#F3EFE6] focus:outline-none"
                  >
                    {model.skinFamilies.map((sf) => (
                      <option key={sf.index} value={sf.index}>
                        {sf.index}: {sf.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={model.skinFamilies.length <= 1}
                    onClick={() => cycleSkin(1)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#26262E] bg-[#0D0D10] text-[#DFD9CC] hover:border-[#F3EFE6]/60 hover:text-[#F3EFE6] disabled:opacity-40"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {model.bodygroups.length === 0 ? (
              <div className="space-y-2.5 py-4 text-center">
                <p className="text-xs text-[#787772]">
                  {model.isStandaloneViewer
                    ? 'Önizleme modundasın. Sağ panelden parçaları inceleyip gizleyebilir/silebilir veya kendi modelinin üzerine yükleyip parça aktarabilirsin.'
                    : 'Bu modelde bodygroup tanımı bulunamadı. Parça sekmesinden yeni bodygroup ekleyebilirsin.'}
                </p>
                {model.bones.length === 0 && (
                  <button
                    type="button"
                    onClick={onAttachValveBipedSkeleton}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#F3EFE6]/40 bg-[#1C1C22] px-3 py-1.5 text-[11px] font-medium text-[#F3EFE6] hover:bg-[#26262E]"
                  >
                    <Bone className="h-3.5 w-3.5" />
                    <span>GMod İskeleti Ekle (ValveBiped)</span>
                  </button>
                )}
              </div>
            ) : (
              model.bodygroups.map((bg) => {
                const activeOpt = bg.options[bg.activeIndex] ?? bg.options[0];
                return (
                  <div
                    key={bg.id}
                    className="rounded-lg border border-[#26262E] bg-[#141418] p-2.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#F3EFE6] truncate pr-2">
                        {bg.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[#DFD9CC] tabular-nums">
                        {bg.activeIndex + 1} / {bg.options.length}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={bg.options.length <= 1}
                        onClick={() => cycleGroup(bg, -1)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#26262E] bg-[#0D0D10] text-[#DFD9CC] hover:border-[#F3EFE6]/60 hover:text-[#F3EFE6] disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>

                      <select
                        value={bg.activeIndex}
                        onChange={(e) =>
                          onChangeBodygroupOption(bg.id, parseInt(e.target.value, 10))
                        }
                        className="min-w-0 flex-1 rounded border border-[#26262E] bg-[#08080A] px-2 py-1 text-xs text-[#F3EFE6] focus:border-[#F3EFE6] focus:outline-none"
                      >
                        {bg.options.map((opt) => (
                          <option key={opt.index} value={opt.index}>
                            {opt.index}: {opt.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={bg.options.length <= 1}
                        onClick={() => cycleGroup(bg, 1)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#26262E] bg-[#0D0D10] text-[#DFD9CC] hover:border-[#F3EFE6]/60 hover:text-[#F3EFE6] disabled:opacity-40"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#9A9890] tabular-nums">
                      <span>{activeOpt?.isBlank ? 'Gizli (Blank)' : 'Aktif Parça'}</span>
                      <span>
                        {activeOpt?.triangleCount
                          ? `${activeOpt.triangleCount.toLocaleString('tr-TR')} üçgen`
                          : '0 üçgen'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787772]" />
              <input
                type="text"
                value={boneQuery}
                onChange={(e) => setBoneQuery(e.target.value)}
                placeholder="Kemik ara (Head1, Spine2...)"
                className="w-full rounded-md border border-[#26262E] bg-[#08080A] py-1.5 pl-8 pr-2.5 text-xs text-[#F3EFE6] placeholder:text-[#787772] focus:border-[#F3EFE6] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              {filteredBones.map((bone) => {
                const isSelected = bone.name === selectedBoneName;
                return (
                  <button
                    key={bone.id}
                    type="button"
                    onClick={() => onSelectBone(bone.name)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-[#F3EFE6] text-[#08080A] font-semibold'
                        : 'text-[#DFD9CC] hover:bg-[#141418]'
                    }`}
                  >
                    <span className="truncate font-mono text-[11px]">
                      {bone.name.replace('ValveBiped.Bip01_', '')}
                    </span>
                    <span
                      className={`ml-2 shrink-0 font-mono text-[10px] tabular-nums ${
                        isSelected ? 'text-[#08080A]/70' : 'text-[#787772]'
                      }`}
                    >
                      #{bone.id}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
