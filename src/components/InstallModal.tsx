import { Download, Laptop, Share, Smartphone, X } from 'lucide-react';

interface InstallModalProps {
  onClose: () => void;
  canDirectInstall: boolean;
  onDirectInstall: () => void;
}

export function InstallModal({
  onClose,
  canDirectInstall,
  onDirectInstall,
}: InstallModalProps) {
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="install-modal-title">Installer Filigrane Local</h2>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Fermer"
          >
            <X size={18} />
          </button>
        </div>

        <p className="modal-intro">
          Cette application fonctionne <strong>100 % hors-ligne</strong> et ne
          passe par aucun store payant. Une fois ajoutée, elle s’ouvre en plein
          écran comme une vraie app.
        </p>

        {canDirectInstall && (
          <button
            type="button"
            className="btn-primary modal-install-cta"
            onClick={() => {
              onDirectInstall();
              onClose();
            }}
          >
            <Download size={18} />
            <span>Installer maintenant sur cet appareil</span>
          </button>
        )}

        <div className="install-guides">
          <div className="guide-item">
            <div className="guide-icon">
              <Share size={18} />
            </div>
            <div>
              <h3>iPhone / iPad (Safari)</h3>
              <ol>
                <li>Ouvre ce lien dans <strong>Safari</strong>.</li>
                <li>
                  Touche le bouton <strong>Partager</strong> (carré avec flèche vers
                  le haut).
                </li>
                <li>
                  Choisis <strong>Sur l’écran d’accueil</strong> puis{' '}
                  <strong>Ajouter</strong>.
                </li>
              </ol>
            </div>
          </div>

          <div className="guide-item">
            <div className="guide-icon">
              <Smartphone size={18} />
            </div>
            <div>
              <h3>Android (Chrome / Brave)</h3>
              <ol>
                <li>Ouvre le menu <strong>⋮</strong> en haut à droite.</li>
                <li>
                  Touche <strong>Installer l’application</strong> (ou{' '}
                  <em>Ajouter à l’écran d’accueil</em>).
                </li>
              </ol>
            </div>
          </div>

          <div className="guide-item">
            <div className="guide-icon">
              <Laptop size={18} />
            </div>
            <div>
              <h3>Mac (Safari / Chrome)</h3>
              <ol>
                <li>
                  <strong>Safari</strong> : menu <em>Fichier → Ajouter au Dock…</em>
                </li>
                <li>
                  <strong>Chrome / Arc</strong> : clique sur l’icône d’installation
                  dans la barre d’adresse.
                </li>
              </ol>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
