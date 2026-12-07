import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  AddonExportConfig,
  AttachmentItem,
  MaterialSlot,
  ParsedSourceModel,
} from '../types/gmod';
import {
  buildAddonZipBlob,
  buildSelectedEntriesZipBlob,
  generateSinglePackageEntryData,
  previewPackageEntries,
  shouldIncludeOriginalMdlBinaries,
} from '../source/addonPackager';
import {
  generateQC,
  QcFixAction,
  slugifySourceName,
  validateModelForQC,
} from '../source/smdCodec';
import {
  exportMeshesToGLBBlob,
  exportMeshesToOBJString,
  triggerBlobDownload,
} from '../source/partExporter';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  config: AddonExportConfig;
  model: ParsedSourceModel | null;
  materials: MaterialSlot[];
  attachments: AttachmentItem[];
  onUpdateConfig: (patch: Partial<AddonExportConfig>) => void;
  onFixQcIssue?: (action: QcFixAction) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  config,
  model,
  materials,
  attachments,
  onUpdateConfig,
  onFixQcIssue,
}) => {
  const [tab, setTab] = useState<'zip' | 'qc' | 'local'>('zip');
  const [isPacking, setIsPacking] = useState(false);
  const [packSuccess, setPackSuccess] = useState<string | null>(null);
  const [packError, setPackError] = useState<string | null>(null);
  const [copiedQc, setCopiedQc] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const [gmodBinPath, setGmodBinPath] = useState(
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\GarrysMod\\bin'
  );
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const [localRunning, setLocalRunning] = useState(false);

  const entries = useMemo(
    () => (model ? previewPackageEntries(config, model, materials, attachments) : []),
    [config, model, materials, attachments]
  );

  useEffect(() => {
    setSelectedPaths(new Set(entries.map((e) => e.path)));
  }, [entries]);

  const qcText = useMemo(
    () => (model ? generateQC(config, attachments, model) : '// Önce bir model yükleyin.'),
    [config, attachments, model]
  );

  const qcIssues = useMemo(
    () => validateModelForQC(model, config, materials, attachments),
    [model, config, materials, attachments]
  );

  const includeOrigBinaries = useMemo(
    () => (model ? shouldIncludeOriginalMdlBinaries(config, model, attachments) : true),
    [config, model, attachments]
  );

  if (!open) return null;

  const handleDownloadZip = async () => {
    if (!model) return;
    setIsPacking(true);
    setPackError(null);
    setPackSuccess(null);
    try {
      const { blob, fileName } = await buildAddonZipBlob(config, model, materials, attachments);
      triggerBlobDownload(blob, fileName);
      setPackSuccess(`${fileName} oluşturuldu (${entries.length} dosya). Geri yüklemeye hazır.`);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'ZIP oluşturulurken hata oluştu.');
    } finally {
      setIsPacking(false);
    }
  };

  const handleDownloadSelectedZip = async () => {
    if (!model || selectedPaths.size === 0) return;
    setIsPacking(true);
    setPackError(null);
    setPackSuccess(null);
    try {
      const { blob, fileName, count } = await buildSelectedEntriesZipBlob(
        Array.from(selectedPaths),
        config,
        model,
        materials,
        attachments
      );
      triggerBlobDownload(blob, fileName);
      setPackSuccess(`${fileName} indirildi (${count} seçili dosya).`);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Seçili dosyalar paketlenemedi.');
    } finally {
      setIsPacking(false);
    }
  };

  const handleDownloadSingleEntry = async (entryPath: string) => {
    if (!model) return;
    try {
      const res = await generateSinglePackageEntryData(
        entryPath,
        config,
        model,
        materials,
        attachments
      );
      if (!res) {
        setPackError(`${entryPath} henüz indirilebilir veriye sahip değil.`);
        return;
      }
      if (typeof res.data === 'string') {
        triggerBlobDownload(new Blob([res.data], { type: 'text/plain;charset=utf-8' }), res.fileName);
      } else {
        const copy = new Uint8Array(res.data.length);
        copy.set(res.data);
        triggerBlobDownload(new Blob([copy.buffer], { type: 'application/octet-stream' }), res.fileName);
      }
      setPackSuccess(`${res.fileName} tek dosya olarak indirildi.`);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Dosya indirilemedi.');
    }
  };

  const handleDownloadStandaloneFormat = async (fmt: 'glb' | 'obj') => {
    if (!model) return;
    const visibleMeshes = model.meshes.filter((m) => m.visible !== false);
    if (visibleMeshes.length === 0) {
      setPackError('Dışa aktarılacak görünür mesh bulunamadı.');
      return;
    }
    const baseName = slugifySourceName(config.modelId || model.modelName || 'model');
    try {
      setIsPacking(true);
      if (fmt === 'glb') {
        const blob = await exportMeshesToGLBBlob(visibleMeshes, materials, model);
        triggerBlobDownload(blob, `${baseName}.glb`);
        setPackSuccess(`${baseName}.glb (boyama & şekil düzenlemeli) indirildi.`);
      } else {
        const objText = exportMeshesToOBJString(visibleMeshes);
        triggerBlobDownload(new Blob([objText], { type: 'text/plain;charset=utf-8' }), `${baseName}.obj`);
        setPackSuccess(`${baseName}.obj indirildi.`);
      }
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Model dışa aktarılamadı.');
    } finally {
      setIsPacking(false);
    }
  };

  const handleLocalCompile = async () => {
    if (!model) return;
    setLocalRunning(true);
    setLocalStatus(null);
    try {
      const { blob } = await buildAddonZipBlob(config, model, materials, attachments);
      const buffer = await blob.arrayBuffer();
      const base64Zip = btoa(
        new Uint8Array(buffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
      );
      const res = await fetch('/api/local-compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gmodBinPath,
          modelId: config.modelId,
          zipBase64: base64Zip,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setLocalStatus(json.message || 'Yerel derleme başarısız.');
      } else {
        setLocalStatus(json.message || 'Derleme tamamlandı.');
      }
    } catch {
      setLocalStatus(
        'Yerel sunucu köprüsüne bağlanılamadı. Bulut önizlemede ZIP indirip içindeki compile_and_pack.bat dosyasını çalıştırabilirsin.'
      );
    } finally {
      setLocalRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#26262E] bg-[#0D0D10] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#26262E] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F3EFE6]">
              GMod PlayerModel Addon Paketi
            </h2>
            <p className="mt-0.5 text-xs text-[#9A9890]">
              VMT/VTF materyaller, model dosyaları, .qc/.smd kaynakları ve tek tıkla derleyici scripti tek pakette.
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

        {/* Tabs */}
        <div className="flex gap-1 border-b border-[#26262E] bg-[#08080A] px-5 py-2">
          <button
            type="button"
            onClick={() => setTab('zip')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'zip' ? 'bg-[#1C1C22] text-[#F3EFE6]' : 'text-[#9A9890] hover:text-[#DFD9CC]'
            }`}
          >
            Addon ZIP Paketi ({entries.length} Dosya)
          </button>
          <button
            type="button"
            onClick={() => setTab('qc')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'qc' ? 'bg-[#1C1C22] text-[#F3EFE6]' : 'text-[#9A9890] hover:text-[#DFD9CC]'
            }`}
          >
            Üretilen .QC Scripti
          </button>
          <button
            type="button"
            onClick={() => setTab('local')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === 'local' ? 'bg-[#1C1C22] text-[#F3EFE6]' : 'text-[#9A9890] hover:text-[#DFD9CC]'
            }`}
          >
            Yerel PC Derleyici
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'zip' && (
            <div className="space-y-4">
              {qcIssues.length === 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Otomatik hata taraması temiz: İskelet, mesh ve dokular dışa aktarıma hazır.</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {qcIssues.map((iss, idx) => (
                    <div
                      key={idx}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        iss.level === 'error'
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{iss.message}</span>
                      </div>
                      {iss.fixAction && iss.fixLabel && onFixQcIssue && (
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

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Addon Başlığı (addon.json)</label>
                  <input
                    type="text"
                    value={config.addonTitle}
                    onChange={(e) => onUpdateConfig({ addonTitle: e.target.value })}
                    className="mt-1 w-full rounded-md border border-[#26262E] bg-[#08080A] px-3 py-1.5 text-xs text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Model Dosya Adı (.mdl)</label>
                  <input
                    type="text"
                    value={config.modelId}
                    onChange={(e) => onUpdateConfig({ modelId: e.target.value })}
                    className="mt-1 w-full rounded-md border border-[#26262E] bg-[#08080A] px-3 py-1.5 font-mono text-xs text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Klasör Yolu (models/...)</label>
                  <input
                    type="text"
                    value={config.modelNamespace}
                    onChange={(e) => onUpdateConfig({ modelNamespace: e.target.value })}
                    className="mt-1 w-full rounded-md border border-[#26262E] bg-[#08080A] px-3 py-1.5 font-mono text-xs text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9A9890]">Hazırlayan</label>
                  <input
                    type="text"
                    value={config.author}
                    onChange={(e) => onUpdateConfig({ author: e.target.value })}
                    className="mt-1 w-full rounded-md border border-[#26262E] bg-[#08080A] px-3 py-1.5 text-xs text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none"
                  />
                </div>
              </div>

              {model && Object.keys(model.rawFiles).length > 0 && (
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#26262E] bg-[#08080A] px-3 py-2 text-xs text-[#C8C3B8]">
                  <div>
                    <div className="font-medium text-[#F3EFE6]">
                      Orijinal .mdl / .vvd / .vtx ikili dosyalarını pakete koy
                    </div>
                    <div className="text-[10px] text-[#787772]">
                      Kıyafet/mesh/silgi düzenlemesi yaptıysan kapalı bırakıp source_compile içindeki .bat ile derle.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={includeOrigBinaries}
                    onChange={(e) =>
                      onUpdateConfig({ qcIncludeOriginalMdlBinaries: e.target.checked })
                    }
                    className="accent-[#F3EFE6] ml-3"
                  />
                </label>
              )}

              <div className="flex items-center justify-between rounded-lg border border-[#26262E] bg-[#08080A] px-3 py-2 text-xs">
                <div>
                  <div className="font-medium text-[#F3EFE6]">Direkt 3D Model İndir (Dokulu GLB / OBJ)</div>
                  <div className="text-[10px] text-[#787772]">
                    Tüm boyama, silgi ve şekil düzenlemeleri işlenmiş halde tek dosya indir.
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isPacking || !model}
                    onClick={() => handleDownloadStandaloneFormat('glb')}
                    className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2.5 py-1 text-[11px] font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60 disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    <span>.GLB</span>
                  </button>
                  <button
                    type="button"
                    disabled={isPacking || !model}
                    onClick={() => handleDownloadStandaloneFormat('obj')}
                    className="flex items-center gap-1 rounded border border-[#26262E] bg-[#141418] px-2.5 py-1 text-[11px] font-medium text-[#DFD9CC] hover:border-[#F3EFE6]/60 disabled:opacity-40"
                  >
                    <Download className="h-3 w-3" />
                    <span>.OBJ</span>
                  </button>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#C8C3B8]">
                  <span>Pakete Dahil Dosyalar (Tek Tek veya Seçerek İndir)</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedPaths.size === entries.length) {
                          setSelectedPaths(new Set());
                        } else {
                          setSelectedPaths(new Set(entries.map((e) => e.path)));
                        }
                      }}
                      className="text-[11px] text-[#DFD9CC] hover:text-[#F3EFE6]"
                    >
                      {selectedPaths.size === entries.length ? 'Seçimi Kaldır' : 'Tümünü Seç'}
                    </button>
                    <button
                      type="button"
                      disabled={selectedPaths.size === 0 || isPacking}
                      onClick={handleDownloadSelectedZip}
                      className="rounded border border-[#F3EFE6]/30 bg-[#1C1C22] px-2 py-0.5 text-[10px] font-semibold text-[#F3EFE6] hover:border-[#F3EFE6]/60 disabled:opacity-40"
                    >
                      Seçilileri İndir ({selectedPaths.size})
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto rounded-lg border border-[#26262E] bg-[#08080A] divide-y divide-[#1C1C22]">
                  {entries.map((entry) => {
                    const checked = selectedPaths.has(entry.path);
                    return (
                      <div
                        key={entry.path}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-[#141418]"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedPaths((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(entry.path);
                                else next.delete(entry.path);
                                return next;
                              });
                            }}
                            className="accent-[#F3EFE6] shrink-0"
                          />
                          <span className="truncate font-mono text-[11px] text-[#DFD9CC]">
                            {entry.path}
                          </span>
                        </label>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] text-[#787772]">{entry.kind}</span>
                          <button
                            type="button"
                            onClick={() => handleDownloadSingleEntry(entry.path)}
                            className="rounded border border-[#26262E] bg-[#1C1C22] p-1 text-[#C8C3B8] hover:border-[#F3EFE6]/60 hover:text-[#F3EFE6]"
                            title="Sadece bu dosyayı indir"
                          >
                            <Download className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {packSuccess && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  {packSuccess}
                </div>
              )}
              {packError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {packError}
                </div>
              )}
            </div>
          )}

          {tab === 'qc' && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs text-[#9A9890]">
                  Otomatik oluşturulan Source .qc derleme dosyası
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(qcText);
                    setCopiedQc(true);
                    setTimeout(() => setCopiedQc(false), 1500);
                  }}
                  className="flex items-center gap-1 text-xs text-[#F3EFE6] hover:text-[#DFD9CC]"
                >
                  {copiedQc ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedQc ? 'Kopyalandı' : 'Kopyala'}</span>
                </button>
              </div>
              <pre className="max-h-72 overflow-auto rounded-lg border border-[#26262E] bg-[#08080A] p-3.5 font-mono text-[11px] leading-relaxed text-[#DFD9CC]">
                {qcText}
              </pre>
            </div>
          )}

          {tab === 'local' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3.5 text-xs leading-relaxed text-[#C8C3B8]">
                Bu uygulamayı kendi Windows bilgisayarında (<code className="text-[#F3EFE6]">npm run dev</code>) çalıştırdığında, aşağıdaki yerel köprü doğrudan bilgisayarındaki <code className="text-[#DFD9CC]">studiomdl.exe</code> ve <code className="text-[#DFD9CC]">gmad.exe</code> araçlarını tetikleyebilir.
              </div>

              <div>
                <label className="block text-[11px] text-[#9A9890]">
                  GarrysMod/bin Klasör Yolu
                </label>
                <input
                  type="text"
                  value={gmodBinPath}
                  onChange={(e) => setGmodBinPath(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#26262E] bg-[#08080A] px-3 py-2 font-mono text-xs text-[#F3EFE6] focus:border-[#F3EFE6]/60 focus:outline-none"
                />
              </div>

              <button
                type="button"
                disabled={localRunning}
                onClick={handleLocalCompile}
                className="flex items-center gap-2 rounded-lg border border-[#26262E] bg-[#141418] px-4 py-2 text-xs font-medium text-[#F3EFE6] hover:border-[#F3EFE6]/60 hover:bg-[#1C1C22] disabled:opacity-50"
              >
                <Terminal className="h-4 w-4" />
                <span>{localRunning ? 'Derleniyor...' : 'Yerel PC’de Derle (.mdl + .gma)'}</span>
              </button>

              {localStatus && (
                <div className="rounded-lg border border-[#26262E] bg-[#08080A] p-3 text-xs text-[#DFD9CC]">
                  {localStatus}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#26262E] bg-[#08080A] px-5 py-3.5">
          <span className="text-xs text-[#9A9890]">
            ZIP içindeki <span className="font-mono text-[#F3EFE6]">compile_and_pack.bat</span> ile tek tıkla derlenebilir.
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#26262E] px-4 py-2 text-xs font-medium text-[#C8C3B8] hover:bg-[#1C1C22]"
            >
              Kapat
            </button>
            <button
              type="button"
              disabled={isPacking || !model}
              onClick={handleDownloadZip}
              className="flex items-center gap-2 rounded-lg bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#08080A] transition-colors hover:bg-[#DFD9CC] disabled:opacity-50 whitespace-nowrap"
            >
              {isPacking ? (
                <FileArchive className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>{isPacking ? 'Paketleniyor...' : 'Addon ZIP İndir'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
