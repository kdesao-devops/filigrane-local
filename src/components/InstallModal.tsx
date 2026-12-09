import type { ReactNode } from 'react';
import { Download, Laptop, Share, Smartphone, X } from 'lucide-react';

export function Modal({
  title, titleId, onClose, compact = false, children,
}: {
  title: string; titleId: string; onClose: () => void; compact?: boolean; children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={onClose}>
      <div className={`modal-card ${compact ? 'modal-card-compact' : ''}`.trim()} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Fermer">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const GUIDES = [
  {
    icon: Share,
    title: 'iPhone / iPad (Safari)',
    steps: [
      <>Ouvre ce lien dans <strong>Safari</strong>.</>,
      <>Touche le bouton <strong>Partager</strong> (carré avec flèche vers le haut).</>,
      <>Choisis <strong>Sur l’écran d’accueil</strong> puis <strong>Ajouter</strong>.</>,
    ],
  },
  {
    icon: Smartphone,
    title: 'Android (Chrome / Brave)',
    steps: [
      <>Ouvre le menu <strong>⋮</strong> en haut à droite.</>,
      <>Touche <strong>Installer l’application</strong> (ou <em>Ajouter à l’écran d’accueil</em>).</>,
    ],
  },
  {
    icon: Laptop,
    title: 'Mac (Safari / Chrome)',
    steps: [
      <><strong>Safari</strong> : menu <em>Fichier → Ajouter au Dock…</em></>,
      <><strong>Chrome / Arc</strong> : clique sur l’icône d’installation dans la barre d’adresse.</>,
    ],
  },
];

export function InstallModal({
  onClose, canDirectInstall, onDirectInstall,
}: {
  onClose: () => void; canDirectInstall: boolean; onDirectInstall: () => void;
}) {
  return (
    <Modal title="Installer Filigrane Local" titleId="install-modal-title" onClose={onClose}>
      <p className="modal-intro">
        Cette application fonctionne <strong>100 % hors-ligne</strong> et ne passe par aucun store payant. Une fois ajoutée, elle s’ouvre en plein écran comme une vraie app.
      </p>

      {canDirectInstall && (
        <button type="button" className="btn-primary modal-install-cta" onClick={() => { onDirectInstall(); onClose(); }}>
          <Download size={18} />
          <span>Installer maintenant sur cet appareil</span>
        </button>
      )}

      <div className="install-guides">
        {GUIDES.map(({ icon: Icon, title, steps }) => (
          <div key={title} className="guide-item">
            <div className="guide-icon"><Icon size={18} /></div>
            <div>
              <h3>{title}</h3>
              <ol>{steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
