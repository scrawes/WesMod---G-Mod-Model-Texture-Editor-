import React, { useEffect, useState } from 'react';
import { Layers, Link2, RefreshCw, Shirt, Sparkles, X } from 'lucide-react';
import {
  MaterialSlot,
  ParsedSourceMesh,
  ParsedSourceModel,
  SourceBone,
} from '../types/gmod';
import { autoMapBonesToTarget } from '../source/boneMapper';
import { BoneMapperModal } from './BoneMapperModal';

export interface PendingIncomingModel {
  incomingModel: ParsedSourceModel;
  incomingMaterials: MaterialSlot[];
  fileName: string;
}

export interface MergeTransferOptions {
  selectedMeshIds: string[];
  replaceTargetMeshId: string | null;
  targetBodygroupName: string;
  autoAlign: boolean;
  transferMode: 'outfit_set' | 'rigid_prop';
  skinTransferMode: 'smart' | 'nearest_body';
  hideCoveredBody: boolean;
  inflateMm: number;
  boneMapping: Record<number, string>;
}

interface ImportMergeModalProps {
  pending: PendingIncomingModel | null;
  currentMeshes: ParsedSourceMesh[];
  targetBones: SourceBone[];
  onClose: () => void;
  onReplaceMainModel: () => void;
  onMergeSelectedMeshes: (options: MergeTransferOptions) => void;
}

export const ImportMergeModal: React.FC<ImportMergeModalProps> = ({
  pending,
  currentMeshes,
  targetBones,
  onClose,
  onReplaceMainModel,
  onMergeSelectedMeshes,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [replaceTargetId, setReplaceTargetId] = useState<string>('');
  const [targetGroup, setTargetGroup] = useState<string>('Kıyafet');
  const [autoAlign, setAutoAlign] = useState<boolean>(true);
  const [transferMode, setTransferMode] = useState<'outfit_set' | 'rigid_prop'>('outfit_set');
  const [skinTransferMode, setSkinTransferMode] = useState<'smart' | 'nearest_body'>('smart');
  const [hideCoveredBody, setHideCoveredBody] = useState<boolean>(true);
  const [inflateMm, setInflateMm] = useState<number>(3);
  const [boneMapping, setBoneMapping] = useState<Record<number, string>>({});
  const [showMapper, setShowMapper] = useState(false);

  useEffect(() => {
    if (pending) {
      setSelectedIds(pending.incomingModel.meshes.map((m) => m.id));
      setReplaceTargetId('');
      const hasRigOrMulti =
        pending.incomingModel.bones.length >= 4 || pending.incomingModel.meshes.length > 1;
      setTransferMode(hasRigOrMulti ? 'outfit_set' : 'rigid_prop');
      setBoneMapping(autoMapBonesToTarget(pending.incomingModel.bones, targetBones));
    }
  }, [pending, targetBones]);

  if (!pending) return null;

  const { incomingModel, fileName } = pending;
  const matchedBoneCount = Object.values(boneMapping).filter(Boolean).length;

  const toggleMesh = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
        <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#26262E] bg-[#0D0D10] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#26262E] px-5 py-4">
            <div className="min-w-0 pr-4">
              <h2 className="font-display text-base font-semibold text-[#F3EFE6] truncate">
                Model / Paket Yüklendi: {fileName}
              </h2>
              <p className="mt-0.5 text-xs text-[#9A9890]">
                Sahnedeki ana modeli değiştirebilir veya tişört/pantolon/ayakkabı setini kemik ağırlığı aktararak mevcut karaktere giydirebilirsin.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-[#9A9890] hover:bg-[#1C1C22] hover:text-[#F3EFE6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <button
              type="button"
              onClick={onReplaceMainModel}
              className="flex w-full items-center justify-between rounded-lg border border-[#F3EFE6]/30 bg-[#141418] px-4 py-3 text-left transition-colors hover:border-[#F3EFE6]/60 hover:bg-[#1C1C22]"
            >
              <div>
                <div className="text-xs font-semibold text-[#F3EFE6]">
                  Ana Model Olarak Aç & Görüntüle (Sahneyi Değiştir)
                </div>
                <div className="mt-0.5 text-[11px] text-[#9A9890]">
                  {incomingModel.bones.length} kemik, {incomingModel.meshes.length} parça ve dokularıyla sahneye yükle.
                </div>
              </div>
              <RefreshCw className="h-4 w-4 shrink-0 text-[#F3EFE6]" />
            </button>

            <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F3EFE6]">
                  <Layers className="h-4 w-4 text-[#DFD9CC]" />
                  <span>Mevcut Karaktere Kıyafet Seti / Parça Aktar</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.length === incomingModel.meshes.length
                        ? []
                        : incomingModel.meshes.map((m) => m.id)
                    )
                  }
                  className="text-[11px] text-[#9A9890] hover:text-[#F3EFE6]"
                >
                  {selectedIds.length === incomingModel.meshes.length ? 'Hiçbirini Seçme' : 'Tümünü Seç'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTransferMode('outfit_set')}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    transferMode === 'outfit_set'
                      ? 'border-[#F3EFE6] bg-[#1C1C22] text-[#F3EFE6]'
                      : 'border-[#26262E] bg-[#141418] text-[#9A9890] hover:text-[#DFD9CC]'
                  }`}
                >
                  <Shirt className="h-4 w-4 shrink-0 text-[#F3EFE6]" />
                  <div>
                    <div className="font-semibold">Tam Kıyafet Seti (Rigli)</div>
                    <div className="text-[10px] text-[#9A9890]">Tişört, pantolon, ayakkabı · İskeletle bükülür</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setTransferMode('rigid_prop')}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    transferMode === 'rigid_prop'
                      ? 'border-[#F3EFE6] bg-[#1C1C22] text-[#F3EFE6]'
                      : 'border-[#26262E] bg-[#141418] text-[#9A9890] hover:text-[#DFD9CC]'
                  }`}
                >
                  <Sparkles className="h-4 w-4 shrink-0 text-[#DFD9CC]" />
                  <div>
                    <div className="font-semibold">Sabit Aksesuar</div>
                    <div className="text-[10px] text-[#9A9890]">Maske, şapka, gözlük, asa · Tek kemiğe bağlanır</div>
                  </div>
                </button>
              </div>

              <div className="max-h-36 overflow-y-auto divide-y divide-[#1C1C22] rounded-md border border-[#26262E] bg-[#0D0D10]">
                {incomingModel.meshes.map((m) => {
                  const checked = selectedIds.includes(m.id);
                  const tris = Math.floor(m.indices.length / 3);
                  return (
                    <label
                      key={m.id}
                      className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs hover:bg-[#141418]"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMesh(m.id)}
                          className="accent-[#F3EFE6]"
                        />
                        <span className="truncate text-[#DFD9CC]">{m.bodypartName}</span>
                      </span>
                      <span className="ml-2 shrink-0 font-mono text-[10px] text-[#787772] tabular-nums">
                        {tris.toLocaleString('tr-TR')} üçgen
                      </span>
                    </label>
                  );
                })}
              </div>

              {transferMode === 'outfit_set' && (
                <div className="space-y-2.5 rounded-md border border-[#26262E] bg-[#141418] p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#C8C3B8]">
                      Kemik Eşleşmesi:{' '}
                      <strong className="font-mono text-emerald-300">
                        {incomingModel.bones.length > 0
                          ? `${matchedBoneCount}/${incomingModel.bones.length}`
                          : 'İskeletsiz (Yüzeyden Kopyalanacak)'}
                      </strong>
                    </span>
                    {incomingModel.bones.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowMapper(true)}
                        className="flex items-center gap-1 rounded border border-[#26262E] bg-[#1C1C22] px-2 py-1 text-[11px] text-[#DFD9CC] hover:border-[#F3EFE6]/50"
                      >
                        <Link2 className="h-3 w-3" />
                        <span>Kemikleri Düzenle</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] text-[#9A9890]">Kemik Ağırlığı Yöntemi</label>
                      <select
                        value={skinTransferMode}
                        onChange={(e) =>
                          setSkinTransferMode(e.target.value as 'smart' | 'nearest_body')
                        }
                        className="mt-1 w-full rounded border border-[#26262E] bg-[#0D0D10] px-2 py-1.5 text-xs text-[#F3EFE6]"
                      >
                        <option value="smart">Akıllı Eşleme + Gövdeden Kopyala</option>
                        <option value="nearest_body">Doğrudan Gövde Yüzeyinden Kopyala</option>
                      </select>
                    </div>
                    <div>
                      <label className="flex justify-between text-[10px] text-[#9A9890]">
                        <span>Kumaş Şişirme (Çakışma Önleme)</span>
                        <span className="font-mono text-[#F3EFE6]">+{inflateMm} mm</span>
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={12}
                        step={0.5}
                        value={inflateMm}
                        onChange={(e) => setInflateMm(Number(e.target.value))}
                        className="mt-2.5 w-full"
                      />
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[#DFD9CC]">
                    <input
                      type="checkbox"
                      checked={hideCoveredBody}
                      onChange={(e) => setHideCoveredBody(e.target.checked)}
                      className="accent-[#F3EFE6]"
                    />
                    <span>Alt deriyi kıyafetlerin altında otomatik gizle (tersine çevrilebilir)</span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] text-[#9A9890]">Hedef Bodygroup Grubu</label>
                  <input
                    type="text"
                    value={targetGroup}
                    onChange={(e) => setTargetGroup(e.target.value)}
                    className="mt-1 w-full rounded border border-[#26262E] bg-[#0D0D10] px-2.5 py-1.5 text-xs text-[#F3EFE6]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#9A9890]">Eski Parçanın Yerine Koy (Opsiyonel)</label>
                  <select
                    value={replaceTargetId}
                    onChange={(e) => setReplaceTargetId(e.target.value)}
                    className="mt-1 w-full rounded border border-[#26262E] bg-[#0D0D10] px-2 py-1.5 text-xs text-[#F3EFE6]"
                  >
                    <option value="">Yeni Parça Olarak Ekle</option>
                    {currentMeshes.map((cm) => (
                      <option key={cm.id} value={cm.id}>
                        Sil & Değiştir: {cm.bodypartName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#DFD9CC]">
                <input
                  type="checkbox"
                  checked={autoAlign}
                  onChange={(e) => setAutoAlign(e.target.checked)}
                  className="accent-[#F3EFE6]"
                />
                <span>İskelete ve hedef boya göre otomatik hizala & oturt</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-[#26262E] bg-[#08080A] px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#26262E] px-4 py-2 text-xs font-medium text-[#C8C3B8] hover:bg-[#1C1C22]"
            >
              İptal
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() =>
                onMergeSelectedMeshes({
                  selectedMeshIds: selectedIds,
                  replaceTargetMeshId: replaceTargetId || null,
                  targetBodygroupName: targetGroup || 'Kıyafet',
                  autoAlign,
                  transferMode,
                  skinTransferMode,
                  hideCoveredBody,
                  inflateMm,
                  boneMapping,
                })
              }
              className="rounded-lg bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#08080A] transition-colors hover:bg-[#DFD9CC] disabled:opacity-40 whitespace-nowrap"
            >
              Seçili Parçaları Aktar ({selectedIds.length})
            </button>
          </div>
        </div>
      </div>

      <BoneMapperModal
        isOpen={showMapper}
        model={incomingModel}
        targetBones={targetBones}
        initialMapping={boneMapping}
        title="Kıyafet Seti Kemik Eşleşmesini Düzenle"
        applyLabel="Eşleşmeyi Kaydet"
        onClose={() => setShowMapper(false)}
        onApplyCustomMapping={(m) => setBoneMapping(m)}
      />
    </>
  );
};

