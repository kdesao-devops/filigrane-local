import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2, Download, FileImage, FilePlus2, FileText, Layers,
  Loader2, Lock, Share2, Shield, Smartphone, Trash2, Upload, WifiOff, X,
} from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';
import {
  DEFAULT_SETTINGS,
  sanitizePersistedSettings,
  stripSensitiveSettingsForStorage,
  type LoadedDocument,
  type WatermarkSettings,
} from './types';
import { disposeLoadedDocument, loadDocumentFile } from './engine/documentLoader';
import { getEffectiveWatermarkText } from './engine/watermark';
import {
  canShareFile, exportMergedPdf, exportSingleDocument, triggerDownload, triggerNativeShare, type ExportResult,
} from './engine/exporter';
import { PreviewCanvas } from './components/PreviewCanvas';
import { ControlsPanel } from './components/ControlsPanel';
import { InstallModal, Modal } from './components/InstallModal';

const SETTINGS_STORAGE_KEY = 'filigrane-local-settings-v1';
const MAX_OPEN_DOCS = 30;
const FORMAT_PILLS = ['JPEG', 'PNG', 'WebP', 'HEIC iPhone', 'PDF'];
const TRUST_ITEMS = [
  { icon: Lock, title: 'Zéro envoi sur serveur', desc: 'Vos pièces d’identité, permis et justificatifs restent strictement dans la mémoire de votre appareil.' },
  { icon: Shield, title: 'Filigrane indélébile', desc: 'L’aplatissement fusionne le texte dans chaque page pour éviter qu’il soit retiré avec un éditeur PDF.' },
  { icon: WifiOff, title: 'Fonctionne hors-ligne', desc: 'Installable gratuitement sur iPhone, Android et Mac — utilisable même en mode avion.' },
];

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function loadSavedSettings(): WatermarkSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return sanitizePersistedSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function isEmbeddedInFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

const isRunningStandalone = () =>
  typeof window !== 'undefined' &&
  Boolean(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone);

const onActivateKey = (fn: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

export function App() {
  const [settings, setSettings] = useState<WatermarkSettings>(loadSavedSettings);
  const [docs, setDocs] = useState<LoadedDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [exportLabel, setExportLabel] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [pendingShareResult, setPendingShareResult] = useState<ExportResult | null>(null);
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(isRunningStandalone);
  const [offlineReady, setOfflineReady] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const loadSessionRef = useRef(0);
  const docsRef = useRef(docs);
  docsRef.current = docs;

  const nativeShareAvailable = useMemo(() => canShareFile(), []);
  const activeDoc = docs.find((d) => d.id === activeDocId) ?? docs[0] ?? null;
  const isExporting = exportLabel !== null;
  const hasWatermarkText = getEffectiveWatermarkText(settings).length > 0;
  const embeddedInFrame = useMemo(() => isEmbeddedInFrame(), []);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(stripSensitiveSettingsForStorage(settings)));
    } catch { /* quota */ }
  }, [settings]);

  useEffect(() => {
    registerSW({ immediate: true, onOfflineReady: () => setOfflineReady(true) });
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => { e.preventDefault(); setInstallPromptEvent(e as BeforeInstallPromptEvent); };
    const onAppInstalled = () => { setInstallPromptEvent(null); setIsStandalone(true); };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  useEffect(() => () => docsRef.current.forEach(disposeLoadedDocument), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const showToast = (kind: 'success' | 'error', message: string) => setToast({ kind, message });
  const openFilePicker = () => fileInputRef.current?.click();

  async function handleFilesSelected(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length) return;

    const remainingSlots = Math.max(0, MAX_OPEN_DOCS - docsRef.current.length);
    if (remainingSlots === 0) {
      showToast('error', `Limite atteinte : ${MAX_OPEN_DOCS} documents maximum ouverts simultanément.`);
      return;
    }

    const session = loadSessionRef.current;
    setIsLoadingFiles(true);
    const loaded: LoadedDocument[] = [];
    const errors: string[] = [];
    const filesToProcess = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      errors.push(`Seuls ${remainingSlots} fichier(s) supplémentaires ont été pris en compte (limite : ${MAX_OPEN_DOCS}).`);
    }

    for (const file of filesToProcess) {
      if (loadSessionRef.current !== session) break;
      try {
        const doc = await loadDocumentFile(file);
        if (loadSessionRef.current !== session) {
          disposeLoadedDocument(doc);
          break;
        }
        loaded.push(doc);
      } catch (err) {
        errors.push(`${file.name} : ${err instanceof Error ? err.message : 'format non pris en charge'}`);
      }
    }

    if (loadSessionRef.current !== session) {
      loaded.forEach(disposeLoadedDocument);
      setIsLoadingFiles(false);
      return;
    }

    if (loaded.length) {
      setDocs((prev) => [...prev, ...loaded]);
      setActiveDocId(loaded[0].id);
      setCurrentPage(1);
    }

    if (errors.length) showToast('error', errors[0]);
    else if (loaded.length) {
      showToast('success', loaded.length === 1 ? `Document chargé : ${loaded[0].name}` : `${loaded.length} documents chargés localement`);
    }
    setIsLoadingFiles(false);
  }

  function handleRemoveDoc(id: string) {
    const current = docsRef.current;
    const target = current.find((d) => d.id === id);
    if (target) disposeLoadedDocument(target);
    const next = current.filter((d) => d.id !== id);
    setDocs(next);
    setPendingShareResult(null);
    if (activeDocId === id) {
      setActiveDocId(next[0]?.id ?? null);
      setCurrentPage(1);
    }
  }

  function handleClearAll() {
    loadSessionRef.current += 1;
    docsRef.current.forEach(disposeLoadedDocument);
    setDocs([]);
    setActiveDocId(null);
    setPendingShareResult(null);
    setCurrentPage(1);
  }

  async function shareOrDownloadResult(result: ExportResult, preferShare: boolean) {
    if (preferShare && nativeShareAvailable) {
      const outcome = await triggerNativeShare(result);
      if (outcome === 'shared') {
        setPendingShareResult(null);
        showToast('success', `Partagé : ${result.filename}`);
        return;
      }
      if (outcome === 'cancelled') return;
      if (outcome === 'needs_gesture') {
        setPendingShareResult(result);
        return;
      }
    }

    setPendingShareResult(null);
    triggerDownload(result);
    showToast('success', `Fichier enregistré : ${result.filename}`);
  }

  async function runExport(initialLabel: string, task: () => Promise<ExportResult>, preferShare: boolean, fallbackError: string) {
    if (isExporting) return;
    setExportLabel(initialLabel);
    try {
      await shareOrDownloadResult(await task(), preferShare);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : fallbackError);
    } finally {
      setExportLabel(null);
    }
  }

  const handleExportCurrent = (mode: 'download' | 'share') =>
    activeDoc &&
    runExport(
      'Préparation…',
      () =>
        exportSingleDocument(activeDoc, settings, currentPage, (done, total) =>
          setExportLabel(total > 1 ? `Page ${Math.min(done + 1, total)} / ${total}…` : 'Génération…'),
        ),
      mode === 'share',
      "Erreur lors de l'export.",
    );

  const handleExportMergedPdf = () =>
    docs.length > 0 &&
    runExport(
      'Fusion PDF…',
      () =>
        exportMergedPdf(docs, settings, (done, total) =>
          setExportLabel(`Fusion ${Math.min(done + 1, total)} / ${total}…`),
        ),
      nativeShareAvailable,
      'Erreur lors de la fusion PDF.',
    );

  async function handleDirectInstall() {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    if ((await installPromptEvent.userChoice).outcome === 'accepted') setInstallPromptEvent(null);
  }

  const PrimaryExportIcon = nativeShareAvailable ? Share2 : Download;

  if (embeddedInFrame) {
    return (
      <div className="app-shell">
        <main className="main-content">
          <section className="empty-state">
            <div className="dropzone-card">
              <div className="dropzone-icon">
                <Shield size={32} />
              </div>
              <h2>Ouverture directe requise</h2>
              <p className="dropzone-desc">
                Pour protéger vos documents contre le détournement d’interface (clickjacking), Filigrane Local ne fonctionne pas intégré dans une autre page.
              </p>
              <a
                className="btn-primary btn-lg"
                href={typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : './'}
                target="_top"
                rel="noopener noreferrer"
              >
                Ouvrir dans une fenêtre dédiée
              </a>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div
      className="app-shell"
      onDragEnter={(e) => { e.preventDefault(); dragDepthRef.current += 1; setIsDragging(true); }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => { e.preventDefault(); if (--dragDepthRef.current <= 0) { dragDepthRef.current = 0; setIsDragging(false); } }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragging(false);
        if (e.dataTransfer.files.length) void handleFilesSelected(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        className="sr-only"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.heic,.heif,.pdf,application/pdf"
        onChange={(e) => {
          if (e.target.files) {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {isDragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-box">
            <Upload size={40} />
            <p>Relâchez vos images ou PDF ici</p>
            <span>Traitement 100 % local sur votre appareil</span>
          </div>
        </div>
      )}

      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true"><Shield size={19} /></div>
          <div className="brand-text">
            <h1>Filigrane Local</h1>
            <span className="brand-sub">Protection instantanée de documents</span>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="privacy-pill" title="Vos fichiers ne quittent jamais votre appareil">
            <Lock size={13} />
            <span>100 % local</span>
            {offlineReady && <span className="offline-dot" title="Prêt hors-ligne" />}
          </span>

          {!isStandalone && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => setShowInstallModal(true)}>
              <Smartphone size={15} />
              <span className="hide-xs">Installer</span>
            </button>
          )}
        </div>
      </header>

      <main className="main-content">
        {!activeDoc ? (
          <section className="empty-state">
            <div className="dropzone-card" onClick={openFilePicker} role="button" tabIndex={0} onKeyDown={onActivateKey(openFilePicker)}>
              <div className="dropzone-icon">
                {isLoadingFiles ? <Loader2 size={32} className="spin" /> : <Upload size={32} />}
              </div>

              <h2>Ajoutez vos images ou vos PDF</h2>
              <p className="dropzone-desc">
                Glissez-déposez un ou plusieurs fichiers ici, ou sélectionnez-les depuis votre appareil (galerie photo, Fichiers, scanner).
              </p>

              <button
                type="button"
                className="btn-primary btn-lg"
                disabled={isLoadingFiles}
                onClick={(e) => { e.stopPropagation(); openFilePicker(); }}
              >
                <FilePlus2 size={19} />
                <span>{isLoadingFiles ? 'Chargement…' : 'Choisir des fichiers'}</span>
              </button>

              <div className="format-pills" aria-label="Formats pris en charge">
                {FORMAT_PILLS.map((fmt) => <span key={fmt}>{fmt}</span>)}
              </div>
            </div>

            <div className="trust-grid">
              {TRUST_ITEMS.map(({ icon: Icon, title, desc }) => (
                <div key={title} className="trust-card">
                  <Icon size={18} />
                  <div>
                    <h3>{title}</h3>
                    <p>{desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <div className="workspace">
            <div className="workspace-preview-col">
              <div className="file-strip">
                <div className="file-tabs" role="tablist" aria-label="Documents ouverts">
                  {docs.map((doc) => {
                    const selected = doc.id === activeDoc.id;
                    const select = () => { setActiveDocId(doc.id); setCurrentPage(1); };
                    return (
                      <div
                        key={doc.id}
                        role="tab"
                        aria-selected={selected}
                        tabIndex={0}
                        className={`file-tab ${selected ? 'is-active' : ''}`}
                        onClick={select}
                        onKeyDown={onActivateKey(select)}
                      >
                        {doc.kind === 'pdf' ? <FileText size={14} /> : <FileImage size={14} />}
                        <span className="file-tab-name">{doc.name}</span>
                        <button
                          type="button"
                          className="file-tab-close"
                          onClick={(e) => { e.stopPropagation(); handleRemoveDoc(doc.id); }}
                          aria-label={`Retirer ${doc.name}`}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="file-strip-actions">
                  <button type="button" className="btn-ghost btn-sm" onClick={openFilePicker} disabled={isLoadingFiles}>
                    <FilePlus2 size={15} />
                    <span>Ajouter</span>
                  </button>
                  <button type="button" className="btn-icon" onClick={handleClearAll} title="Tout fermer" aria-label="Fermer tous les documents">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <PreviewCanvas doc={activeDoc} currentPage={currentPage} onPageChange={setCurrentPage} settings={settings} />

              <div className="export-bar">
                <button
                  type="button"
                  className="btn-primary export-main-btn"
                  onClick={() => void handleExportCurrent(nativeShareAvailable ? 'share' : 'download')}
                  disabled={isExporting || !hasWatermarkText}
                  title={!hasWatermarkText ? 'Saisissez un texte de filigrane pour exporter' : undefined}
                >
                  {isExporting ? <Loader2 size={18} className="spin" /> : <PrimaryExportIcon size={18} />}
                  <span>{exportLabel ?? (nativeShareAvailable ? 'Partager le résultat' : 'Télécharger le fichier')}</span>
                </button>

                {nativeShareAvailable && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleExportCurrent('download')}
                    disabled={isExporting || !hasWatermarkText}
                    title={!hasWatermarkText ? 'Saisissez un texte de filigrane pour exporter' : 'Télécharger directement le fichier'}
                  >
                    <Download size={18} />
                    <span className="hide-xs">Télécharger</span>
                  </button>
                )}

                {docs.length > 1 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleExportMergedPdf()}
                    disabled={isExporting || !hasWatermarkText}
                    title={!hasWatermarkText ? 'Saisissez un texte de filigrane pour exporter' : 'Regrouper tous les fichiers ouverts en un seul PDF filigrané'}
                  >
                    <Layers size={17} />
                    <span>Fusionner ({docs.length}) en 1 PDF</span>
                  </button>
                )}
              </div>
            </div>

            <ControlsPanel
              settings={settings}
              onChange={setSettings}
              onReset={() => setSettings(DEFAULT_SETTINGS)}
              activeDoc={activeDoc}
            />
          </div>
        )}
      </main>

      {pendingShareResult && (
        <Modal title="Document prêt à partager" titleId="ready-share-title" onClose={() => setPendingShareResult(null)} compact>
          <p className="modal-intro">
            <strong>{pendingShareResult.filename}</strong> est généré localement. Choisis une action ci-dessous :
          </p>
          <div className="ready-share-actions">
            <button type="button" className="btn-primary" onClick={() => void shareOrDownloadResult(pendingShareResult, true)}>
              <Share2 size={18} />
              <span>Ouvrir le menu Partager</span>
            </button>
            <button type="button" className="btn-secondary" onClick={() => void shareOrDownloadResult(pendingShareResult, false)}>
              <Download size={18} />
              <span>Télécharger sur l’appareil</span>
            </button>
          </div>
        </Modal>
      )}

      {showInstallModal && (
        <InstallModal
          onClose={() => setShowInstallModal(false)}
          canDirectInstall={Boolean(installPromptEvent)}
          onDirectInstall={() => void handleDirectInstall()}
        />
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status" aria-live="polite">
          {toast.kind === 'success' ? <CheckCircle2 size={17} /> : <X size={17} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
