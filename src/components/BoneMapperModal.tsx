import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Link2, RefreshCw, Search, X } from 'lucide-react';
import { ParsedSourceModel, SourceBone } from '../types/gmod';
import {
  VALVE_BIPED_STANDARD_NAMES,
  autoMapBonesToTarget,
  buildStandardizedValveBipedModel,
} from '../source/boneMapper';

interface BoneMapperModalProps {
  isOpen: boolean;
  model: ParsedSourceModel | null;
  targetBones?: SourceBone[];
  title?: string;
  applyLabel?: string;
  onClose: () => void;
  onApplyStandardize?: (updatedModel: ParsedSourceModel) => void;
  onApplyCustomMapping?: (mapping: Record<number, string>) => void;
  initialMapping?: Record<number, string>;
}

export const BoneMapperModal: React.FC<BoneMapperModalProps> = ({
  isOpen,
  model,
  targetBones = [],
  title = 'GMod ValveBiped Kemik Eşleştirme Sihirbazı',
  applyLabel = 'ValveBiped İskeletine Dönüştür',
  onClose,
  onApplyStandardize,
  onApplyCustomMapping,
  initialMapping,
}) => {
  const [mapping, setMapping] = useState<Record<number, string>>({});
  const [filter, setFilter] = useState('');

  const targetChoices = useMemo(
    () =>
      targetBones.length > 0
        ? targetBones.map((b) => b.name)
        : VALVE_BIPED_STANDARD_NAMES,
    [targetBones]
  );

  useEffect(() => {
    if (!isOpen || !model) return;
    if (initialMapping && Object.keys(initialMapping).length > 0) {
      setMapping(initialMapping);
    } else {
      setMapping(autoMapBonesToTarget(model.bones, targetBones));
    }
  }, [isOpen, model, targetBones, initialMapping]);

  if (!isOpen || !model) return null;

  const matchedCount = Object.values(mapping).filter(Boolean).length;
  const filteredBones = model.bones.filter((b) =>
    b.name.toLowerCase().includes(filter.toLowerCase())
  );

  const handleAutoMatch = () => {
    setMapping(autoMapBonesToTarget(model.bones, targetBones));
  };

  const handleApply = () => {
    if (onApplyCustomMapping) {
      onApplyCustomMapping(mapping);
      onClose();
      return;
    }
    if (onApplyStandardize) {
      const converted = buildStandardizedValveBipedModel(model, mapping);
      onApplyStandardize(converted);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#26262E] bg-[#0D0D10] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#26262E] px-5 py-4">
          <div className="min-w-0 pr-4">
            <h2 className="font-display text-base font-semibold text-[#F3EFE6] flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#DFD9CC]" />
              <span>{title}</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#9A9890]">
              Mixamo, SFM, Blender, XPS veya farklı oyun iskeletlerini GMod ValveBiped kemiklerine eşle.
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

        <div className="flex items-center justify-between gap-3 border-b border-[#26262E] bg-[#141418] px-5 py-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#787772]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Kaynak kemik ara..."
              className="w-full rounded border border-[#26262E] bg-[#08080A] pl-8 pr-2.5 py-1.5 text-xs text-[#F3EFE6] outline-none focus:border-[#F3EFE6]"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="flex items-center gap-1 text-xs font-mono text-emerald-300 tabular-nums">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {matchedCount}/{model.bones.length} eşleşti
            </span>
            <button
              type="button"
              onClick={handleAutoMatch}
              className="flex items-center gap-1 rounded border border-[#2E2E38] bg-[#1C1C22] px-2.5 py-1.5 text-xs font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60"
            >
              <RefreshCw className="h-3 w-3 text-[#DFD9CC]" />
              <span>Otomatik Eşle</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#1C1C22] px-5 py-2">
          {filteredBones.map((bone) => {
            const mapped = mapping[bone.id] ?? '';
            return (
              <div
                key={bone.id}
                className="flex items-center justify-between gap-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-[#F3EFE6]">{bone.name}</div>
                  <div className="text-[10px] text-[#787772]">ID: {bone.id}</div>
                </div>
                <select
                  value={mapped}
                  onChange={(e) =>
                    setMapping((prev) => ({
                      ...prev,
                      [bone.id]: e.target.value,
                    }))
                  }
                  className={`w-64 rounded border px-2.5 py-1.5 text-xs outline-none ${
                    mapped
                      ? 'border-emerald-500/40 bg-[#111815] text-emerald-200'
                      : 'border-[#26262E] bg-[#08080A] text-[#9A9890]'
                  }`}
                >
                  <option value="">-- Üst Kemiğe Bağla (Eşleşme Yok) --</option>
                  {targetChoices.map((tc) => (
                    <option key={tc} value={tc}>
                      {tc}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
          {filteredBones.length === 0 && (
            <div className="py-8 text-center text-xs text-[#787772]">
              Eşleşen kemik bulunamadı.
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#26262E] bg-[#08080A] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#26262E] px-4 py-2 text-xs font-medium text-[#DFD9CC] hover:bg-[#141418]"
          >
            İptal
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="rounded-lg bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#08080A] transition-colors hover:bg-[#DFD9CC]"
          >
            {applyLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
