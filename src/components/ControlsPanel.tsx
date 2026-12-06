import { useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import {
  COLOR_SWATCHES,
  DEFAULT_SETTINGS,
  TEXT_PRESETS,
  type LoadedDocument,
  type WatermarkSettings,
} from '../types';
import { formatFrenchDate } from '../engine/watermark';

interface ControlsPanelProps {
  settings: WatermarkSettings;
  onChange: (next: WatermarkSettings) => void;
  onReset: () => void;
  activeDoc: LoadedDocument;
}

export function ControlsPanel({
  settings,
  onChange,
  onReset,
  activeDoc,
}: ControlsPanelProps) {
  const [showAdvanced, setShowAdvanced] = useState(true);
  const todayLabel = formatFrenchDate();

  const update = <K extends keyof WatermarkSettings>(
    key: K,
    value: WatermarkSettings[K],
  ) => {
    onChange({ ...settings, [key]: value });
  };

  const isExportPdf =
    settings.exportFormat === 'pdf' ||
    (settings.exportFormat === 'auto' && activeDoc.kind === 'pdf');

  const usesCompressionQuality =
    settings.exportFormat === 'jpeg' ||
    settings.exportFormat === 'webp' ||
    (settings.exportFormat === 'auto' &&
      activeDoc.kind === 'image' &&
      activeDoc.mimeType !== 'image/png') ||
    (isExportPdf && (activeDoc.kind === 'image' || settings.flattenPdf));

  return (
    <aside className="controls-panel" aria-label="Réglages du filigrane">
      {/* Section 1 : Texte & Présets */}
      <section className="panel-card">
        <div className="panel-header">
          <div className="panel-title">
            <Type size={16} />
            <h2>Texte du filigrane</h2>
          </div>
          <button
            type="button"
            className="btn-link"
            onClick={onReset}
            title="Revenir aux réglages par défaut"
          >
            <RotateCcw size={13} />
            <span>Réinitialiser</span>
          </button>
        </div>

        <div className="input-wrap">
          <input
            id="watermark-text-input"
            type="text"
            className="text-input"
            value={settings.text}
            onChange={(e) => update('text', e.target.value)}
            placeholder="Ex : UNIQUEMENT POUR DOSSIER LOCATION"
            maxLength={120}
          />
          {settings.text && (
            <button
              type="button"
              className="input-clear"
              onClick={() => update('text', '')}
              aria-label="Effacer le texte"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <label className="toggle-row">
          <span className="toggle-label">
            <Calendar size={15} className="muted-icon" />
            <span>
              Ajouter la date du jour{' '}
              <span className="muted-pill">{todayLabel}</span>
            </span>
          </span>
          <input
            type="checkbox"
            className="switch-input"
            checked={settings.includeDate}
            onChange={(e) => update('includeDate', e.target.checked)}
          />
        </label>

        <div className="presets-block">
          <div className="micro-label">
            <Sparkles size={12} />
            <span>Modèles rapides</span>
          </div>
          <div className="presets-grid">
            {TEXT_PRESETS.map((preset) => {
              const active = settings.text.trim() === preset.text;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`chip ${active ? 'is-active' : ''}`}
                  onClick={() => update('text', preset.text)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 2 : Apparence */}
      <section className="panel-card">
        <button
          type="button"
          className="panel-header panel-collapse-btn"
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
        >
          <div className="panel-title">
            <Sliders size={16} />
            <h2>Apparence</h2>
          </div>
          {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showAdvanced && (
          <div className="panel-body">
            {/* Couleur */}
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="watermark-color-picker">Couleur</label>
                <span className="field-value">{settings.color.toUpperCase()}</span>
              </div>
              <div className="color-row">
                {COLOR_SWATCHES.map((swatch) => {
                  const selected =
                    settings.color.toLowerCase() === swatch.hex.toLowerCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      className={`color-swatch ${selected ? 'is-selected' : ''}`}
                      style={{ backgroundColor: swatch.hex }}
                      onClick={() => update('color', swatch.hex)}
                      title={swatch.label}
                      aria-label={swatch.label}
                    />
                  );
                })}
                <label className="color-custom" title="Couleur personnalisée">
                  <input
                    id="watermark-color-picker"
                    type="color"
                    value={settings.color}
                    onChange={(e) => update('color', e.target.value)}
                  />
                  <span>Autre</span>
                </label>
              </div>
            </div>

            {/* Opacité */}
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="slider-opacity">Opacité</label>
                <span className="field-value">
                  {Math.round(settings.opacity * 100)} %
                </span>
              </div>
              <input
                id="slider-opacity"
                type="range"
                min={0.06}
                max={0.8}
                step={0.01}
                value={settings.opacity}
                onChange={(e) => update('opacity', parseFloat(e.target.value))}
              />
            </div>

            {/* Inclinaison */}
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="slider-angle">Inclinaison</label>
                <span className="field-value">{settings.angle}°</span>
              </div>
              <input
                id="slider-angle"
                type="range"
                min={-60}
                max={60}
                step={1}
                value={settings.angle}
                onChange={(e) => update('angle', parseInt(e.target.value, 10))}
              />
            </div>

            {/* Taille */}
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="slider-size">Taille du texte</label>
                <span className="field-value">
                  {Math.round(settings.fontScale * 100)} %
                </span>
              </div>
              <input
                id="slider-size"
                type="range"
                min={0.55}
                max={2.0}
                step={0.05}
                value={settings.fontScale}
                onChange={(e) => update('fontScale', parseFloat(e.target.value))}
              />
            </div>

            {/* Espacement */}
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="slider-spacing">Espacement des lignes</label>
                <span className="field-value">{settings.spacing.toFixed(1)}×</span>
              </div>
              <input
                id="slider-spacing"
                type="range"
                min={1.8}
                max={5.5}
                step={0.1}
                value={settings.spacing}
                onChange={(e) => update('spacing', parseFloat(e.target.value))}
              />
            </div>

            {/* Graisse */}
            <div className="field-group">
              <div className="field-label-row">
                <span>Épaisseur</span>
              </div>
              <div className="segmented">
                {(
                  [
                    ['normal', 'Fin'],
                    ['semibold', 'Moyen'],
                    ['bold', 'Gras'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`segmented-btn ${
                      settings.fontWeight === value ? 'is-active' : ''
                    }`}
                    onClick={() => update('fontWeight', value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Section 3 : Format & Sécurité */}
      <section className="panel-card">
        <div className="panel-header">
          <div className="panel-title">
            <ShieldCheck size={16} />
            <h2>Export & sécurité</h2>
          </div>
        </div>

        <div className="panel-body">
          <div className="field-group">
            <div className="field-label-row">
              <span>Format de sortie</span>
            </div>
            <div className="segmented segmented-5">
              {(
                [
                  ['auto', 'Auto'],
                  ['pdf', 'PDF'],
                  ['jpeg', 'JPG'],
                  ['png', 'PNG'],
                  ['webp', 'WebP'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`segmented-btn ${
                    settings.exportFormat === value ? 'is-active' : ''
                  }`}
                  onClick={() => update('exportFormat', value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {isExportPdf && activeDoc.kind === 'pdf' && (
            <label className="toggle-row toggle-row-card">
              <div className="toggle-text-col">
                <span className="toggle-title">
                  Aplatir le PDF (anti-suppression)
                </span>
                <span className="toggle-hint">
                  Fusionne le filigrane dans l’image des pages pour qu’il ne puisse
                  pas être retiré avec un éditeur PDF.
                </span>
              </div>
              <input
                type="checkbox"
                className="switch-input"
                checked={settings.flattenPdf}
                onChange={(e) => update('flattenPdf', e.target.checked)}
              />
            </label>
          )}

          {usesCompressionQuality && (
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="slider-quality">Qualité d'image</label>
                <span className="field-value">
                  {Math.round(settings.jpegQuality * 100)} %
                </span>
              </div>
              <input
                id="slider-quality"
                type="range"
                min={0.65}
                max={0.98}
                step={0.01}
                value={settings.jpegQuality}
                onChange={(e) => update('jpegQuality', parseFloat(e.target.value))}
              />
            </div>
          )}

          {settings.text === DEFAULT_SETTINGS.text &&
            settings.opacity === DEFAULT_SETTINGS.opacity &&
            settings.angle === DEFAULT_SETTINGS.angle && (
              <p className="subtle-footnote">
                Réglages calibrés d’après ton modèle original (bleu marine, 25 %, 30°).
              </p>
            )}
        </div>
      </section>
    </aside>
  );
}
