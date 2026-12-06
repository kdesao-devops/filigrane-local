import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileImage,
  FilePlus2,
  FileText,
  Layers,
  Loader2,
  Lock,
  Share2,
  Shield,
  Smartphone,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';
import {
  DEFAULT_SETTINGS,
  type LoadedDocument,
  type WatermarkSettings,
} from './types';
import {
  disposeLoadedDocument,
  loadDocumentFile,
} from './engine/documentLoader';
import {
  canShareFile,
  exportMergedPdf,
  exportSingleDocument,
  triggerDownload,
  triggerNativeShare,
  type ExportResult,
} from './engine/exporter';
import { PreviewCanvas } from './components/PreviewCanvas';
import { ControlsPanel } from './components/ControlsPanel';
import { InstallModal } from './components/InstallModal';

const SETTINGS_STORAGE_KEY = 'filigrane-local-settings-v1';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function loadSavedSettings(): WatermarkSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<WatermarkSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaMatch = window.matchMedia?.('(display-mode: standalone)').matches;
  const iosStandalone =
    'standalone' in navigator &&
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return Boolean(mediaMatch || iosStandalone);
}

export function App() {
  const [settings, setSettings] = useState<WatermarkSettings>(loadSavedSettings);
  const [docs, setDocs] = useState<LoadedDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [exportState, setExportState] = useState<{
    running: boolean;
    label: string;
  }>({ running: false, label: '' });

  const [toast, setToast] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  const [showInstallModal, setShowInstallModal] = useState(false);
  const [pendingShareResult, setPendingShareResult] = useState<ExportResult | null>(null);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(isRunningStandalone);
  const [offlineReady, setOfflineReady] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docsRef = useRef<LoadedDocument[]>(docs);
  docsRef.current = docs;

  const nativeShareAvailable = useMemo(() => canShareFile(), []);

  // Persister les réglages localement dans le navigateur
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignorer les erreurs de quota / navigation privée stricte
    }
  }, [settings]);

  // Enregistrer le Service Worker PWA pour l'utilisation hors-ligne
  useEffect(() => {
    const updateSW = registerSW({
      immediate: true,
      onOfflineReady() {
        setOfflineReady(true);
      },
    });
    return () => {
      void updateSW;
    };
  }, []);

  // Écouter l'événement d'installation PWA (Android / Chrome / Edge)
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  // Libérer les URL objets & workers PDF à la fermeture
  useEffect(() => {
    return () => {
      for (const doc of docsRef.current) {
        disposeLoadedDocument(doc);
      }
    };
  }, []);

  const showToastMessage = useCallback(
    (kind: 'success' | 'error', message: string) => {
      setToast({ kind, message });
    },
    [],
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const activeDoc = useMemo(
    () => docs.find((d) => d.id === activeDocId) ?? docs[0] ?? null,
    [docs, activeDocId],
  );

  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      setIsLoadingFiles(true);
      const loaded: LoadedDocument[] = [];
      const errors: string[] = [];

      for (const file of files) {
        try {
          const doc = await loadDocumentFile(file);
          loaded.push(doc);
        } catch (err) {
          errors.push(
            `${file.name} : ${
              err instanceof Error ? err.message : 'format non pris en charge'
            }`,
          );
        }
      }

      if (loaded.length > 0) {
        setDocs((prev) => [...prev, ...loaded]);
        setActiveDocId(loaded[0].id);
        setCurrentPage(1);
      }

      if (errors.length > 0) {
        showToastMessage('error', errors[0]);
      } else if (loaded.length > 0) {
        showToastMessage(
          'success',
          loaded.length === 1
            ? `Document chargé : ${loaded[0].name}`
            : `${loaded.length} documents chargés localement`,
        );
      }

      setIsLoadingFiles(false);
    },
    [showToastMessage],
  );

  const handleRemoveDoc = useCallback(
    (id: string) => {
      setDocs((prev) => {
        const target = prev.find((d) => d.id === id);
        if (target) disposeLoadedDocument(target);
        const next = prev.filter((d) => d.id !== id);
        if (activeDocId === id) {
          setActiveDocId(next[0]?.id ?? null);
          setCurrentPage(1);
        }
        return next;
      });
    },
    [activeDocId],
  );

  const handleClearAll = useCallback(() => {
    for (const d of docs) {
      disposeLoadedDocument(d);
    }
    setDocs([]);
    setActiveDocId(null);
    setCurrentPage(1);
  }, [docs]);

  const handleSelectDoc = useCallback((id: string) => {
    setActiveDocId(id);
    setCurrentPage(1);
  }, []);

  const shareOrDownloadResult = useCallback(
    async (result: ExportResult, preferShare: boolean) => {
      if (preferShare && nativeShareAvailable) {
        const outcome = await triggerNativeShare(result);
        if (outcome === 'shared') {
          setPendingShareResult(null);
          showToastMessage('success', `Partagé : ${result.filename}`);
          return;
        }
        if (outcome === 'cancelled') {
          return;
        }
        if (outcome === 'needs_gesture') {
          // Document déjà prêt en mémoire : un seul tap ouvrira le menu Partager iOS/Android sans délai
          setPendingShareResult(result);
          return;
        }
      }

      setPendingShareResult(null);
      triggerDownload(result);
      showToastMessage('success', `Fichier enregistré : ${result.filename}`);
    },
    [nativeShareAvailable, showToastMessage],
  );

  const handleExportCurrent = useCallback(
    async (mode: 'download' | 'share') => {
      if (!activeDoc || exportState.running) return;
      setExportState({ running: true, label: 'Préparation…' });

      try {
        const result = await exportSingleDocument(
          activeDoc,
          settings,
          currentPage,
          (done, total) => {
            setExportState({
              running: true,
              label:
                total > 1 ? `Page ${Math.min(done + 1, total)} / ${total}…` : 'Génération…',
            });
          },
        );

        await shareOrDownloadResult(result, mode === 'share');
      } catch (err) {
        showToastMessage(
          'error',
          err instanceof Error ? err.message : "Erreur lors de l'export.",
        );
      } finally {
        setExportState({ running: false, label: '' });
      }
    },
    [
      activeDoc,
      currentPage,
      exportState.running,
      settings,
      shareOrDownloadResult,
      showToastMessage,
    ],
  );

  const handleExportMergedPdf = useCallback(async () => {
    if (docs.length === 0 || exportState.running) return;
    setExportState({ running: true, label: 'Fusion PDF…' });

    try {
      const result = await exportMergedPdf(docs, settings, (done, total) => {
        setExportState({
          running: true,
          label: `Fusion ${Math.min(done + 1, total)} / ${total}…`,
        });
      });

      await shareOrDownloadResult(result, nativeShareAvailable);
    } catch (err) {
      showToastMessage(
        'error',
        err instanceof Error ? err.message : 'Erreur lors de la fusion PDF.',
      );
    } finally {
      setExportState({ running: false, label: '' });
    }
  }, [
    docs,
    exportState.running,
    nativeShareAvailable,
    settings,
    shareOrDownloadResult,
    showToastMessage,
  ]);

  const handleDirectInstall = useCallback(async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPromptEvent(null);
    }
  }, [installPromptEvent]);

  // Drag & drop global sur toute la fenêtre
  const dragDepthRef = useRef(0);
  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };
  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragging(false);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFilesSelected(e.dataTransfer.files);
    }
  };

  return (
    <div
      className="app-shell"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Input fichier caché (Images + HEIC + PDF, multi-sélection) */}
      <input
        ref={fileInputRef}
        type="file"
        className="sr-only"
        multiple
        accept="image/*,.heic,.heif,.pdf,application/pdf"
        onChange={(e) => {
          if (e.target.files) {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Overlay glisser-déposer */}
      {isDragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-box">
            <Upload size={40} />
            <p>Relâchez vos images ou PDF ici</p>
            <span>Traitement 100 % local sur votre appareil</span>
          </div>
        </div>
      )}

      {/* En-tête */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Shield size={19} />
          </div>
          <div className="brand-text">
            <h1>Filigrane Local</h1>
            <span className="brand-sub">Protection instantanée de documents</span>
          </div>
        </div>

        <div className="topbar-actions">
          <span
            className="privacy-pill"
            title="Vos fichiers ne quittent jamais votre appareil"
          >
            <Lock size={13} />
            <span>100 % local</span>
            {offlineReady && (
              <span className="offline-dot" title="Prêt hors-ligne" />
            )}
          </span>

          {!isStandalone && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setShowInstallModal(true)}
            >
              <Smartphone size={15} />
              <span className="hide-xs">Installer</span>
            </button>
          )}
        </div>
      </header>

      {/* Contenu principal */}
      <main className="main-content">
        {!activeDoc ? (
          <section className="empty-state">
            <div
              className="dropzone-card"
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <div className="dropzone-icon">
                {isLoadingFiles ? (
                  <Loader2 size={32} className="spin" />
                ) : (
                  <Upload size={32} />
                )}
              </div>

              <h2>Ajoutez vos images ou vos PDF</h2>
              <p className="dropzone-desc">
                Glissez-déposez un ou plusieurs fichiers ici, ou sélectionnez-les
                depuis votre appareil (galerie photo, Fichiers, scanner).
              </p>

              <button
                type="button"
                className="btn-primary btn-lg"
                disabled={isLoadingFiles}
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
              >
                <FilePlus2 size={19} />
                <span>
                  {isLoadingFiles ? 'Chargement…' : 'Choisir des fichiers'}
                </span>
              </button>

              <div className="format-pills" aria-label="Formats pris en charge">
                <span>JPEG</span>
                <span>PNG</span>
                <span>WebP</span>
                <span>HEIC iPhone</span>
                <span>PDF</span>
              </div>
            </div>

            <div className="trust-grid">
              <div className="trust-card">
                <Lock size={18} />
                <div>
                  <h3>Zéro envoi sur serveur</h3>
                  <p>
                    Vos pièces d’identité, permis et justificatifs restent
                    strictement dans la mémoire de votre appareil.
                  </p>
                </div>
              </div>
              <div className="trust-card">
                <Shield size={18} />
                <div>
                  <h3>Filigrane indélébile</h3>
                  <p>
                    L’aplatissement fusionne le texte dans chaque page pour éviter
                    qu’il soit retiré avec un éditeur PDF.
                  </p>
                </div>
              </div>
              <div className="trust-card">
                <WifiOff size={18} />
                <div>
                  <h3>Fonctionne hors-ligne</h3>
                  <p>
                    Installable gratuitement sur iPhone, Android et Mac — utilisable
                    même en mode avion.
                  </p>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <div className="workspace">
            {/* Colonne gauche : liste de fichiers + prévisualisation en direct */}
            <div className="workspace-preview-col">
              {/* Barre des fichiers chargés */}
              <div className="file-strip">
                <div className="file-tabs" role="tablist" aria-label="Documents ouverts">
                  {docs.map((doc) => {
                    const selected = doc.id === activeDoc.id;
                    return (
                      <div
                        key={doc.id}
                        role="tab"
                        aria-selected={selected}
                        tabIndex={0}
                        className={`file-tab ${selected ? 'is-active' : ''}`}
                        onClick={() => handleSelectDoc(doc.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleSelectDoc(doc.id);
                          }
                        }}
                      >
                        {doc.kind === 'pdf' ? (
                          <FileText size={14} />
                        ) : (
                          <FileImage size={14} />
                        )}
                        <span className="file-tab-name">{doc.name}</span>
                        <button
                          type="button"
                          className="file-tab-close"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveDoc(doc.id);
                          }}
                          aria-label={`Retirer ${doc.name}`}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="file-strip-actions">
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isLoadingFiles}
                  >
                    <FilePlus2 size={15} />
                    <span>Ajouter</span>
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={handleClearAll}
                    title="Tout fermer"
                    aria-label="Fermer tous les documents"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <PreviewCanvas
                doc={activeDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
                settings={settings}
              />

              {/* Barre d'export (Desktop : sous l'aperçu ; Mobile : sticky en bas) */}
              <div className="export-bar">
                {nativeShareAvailable ? (
                  <>
                    <button
                      type="button"
                      className="btn-primary export-main-btn"
                      onClick={() => void handleExportCurrent('share')}
                      disabled={exportState.running}
                    >
                      {exportState.running ? (
                        <Loader2 size={18} className="spin" />
                      ) : (
                        <Share2 size={18} />
                      )}
                      <span>
                        {exportState.running
                          ? exportState.label
                          : 'Partager le résultat'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleExportCurrent('download')}
                      disabled={exportState.running}
                      title="Télécharger directement le fichier"
                    >
                      <Download size={18} />
                      <span className="hide-xs">Télécharger</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn-primary export-main-btn"
                    onClick={() => void handleExportCurrent('download')}
                    disabled={exportState.running}
                  >
                    {exportState.running ? (
                      <Loader2 size={18} className="spin" />
                    ) : (
                      <Download size={18} />
                    )}
                    <span>
                      {exportState.running
                        ? exportState.label
                        : 'Télécharger le fichier'}
                    </span>
                  </button>
                )}

                {docs.length > 1 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleExportMergedPdf()}
                    disabled={exportState.running}
                    title="Regrouper tous les fichiers ouverts en un seul PDF filigrané"
                  >
                    <Layers size={17} />
                    <span>Fusionner ({docs.length}) en 1 PDF</span>
                  </button>
                )}
              </div>
            </div>

            {/* Colonne droite : réglages */}
            <ControlsPanel
              settings={settings}
              onChange={setSettings}
              onReset={() => setSettings(DEFAULT_SETTINGS)}
              activeDoc={activeDoc}
            />
          </div>
        )}
      </main>

      {/* Modale de partage instantané (sécurité geste utilisateur iOS Safari pour gros PDF) */}
      {pendingShareResult && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ready-share-title"
          onClick={() => setPendingShareResult(null)}
        >
          <div className="modal-card modal-card-compact" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="ready-share-title">Document prêt à partager</h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setPendingShareResult(null)}
                aria-label="Fermer"
              >
                <X size={18} />
              </button>
            </div>
            <p className="modal-intro">
              <strong>{pendingShareResult.filename}</strong> est généré localement.
              Choisis une action ci-dessous :
            </p>
            <div className="ready-share-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => void shareOrDownloadResult(pendingShareResult, true)}
              >
                <Share2 size={18} />
                <span>Ouvrir le menu Partager</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void shareOrDownloadResult(pendingShareResult, false)}
              >
                <Download size={18} />
                <span>Télécharger sur l’appareil</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale d'installation multi-plateforme */}
      {showInstallModal && (
        <InstallModal
          onClose={() => setShowInstallModal(false)}
          canDirectInstall={Boolean(installPromptEvent)}
          onDirectInstall={() => void handleDirectInstall()}
        />
      )}

      {/* Toast de feedback */}
      {toast && (
        <div
          className={`toast toast-${toast.kind}`}
          role="status"
          aria-live="polite"
        >
          {toast.kind === 'success' ? (
            <CheckCircle2 size={17} />
          ) : (
            <X size={17} />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
