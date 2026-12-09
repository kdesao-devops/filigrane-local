import { useState } from 'react';
import { Calendar, ChevronDown, ChevronUp, RotateCcw, ShieldCheck, Sliders, Sparkles, Type, X } from 'lucide-react';
import { COLOR_SWATCHES, DEFAULT_SETTINGS, TEXT_PRESETS, type LoadedDocument, type WatermarkSettings } from '../types';
import { formatFrenchDate } from '../engine/watermark';

const FONT_WEIGHTS = [['normal', 'Fin'], ['semibold', 'Moyen'], ['bold', 'Gras']] as const;
const EXPORT_FORMATS = [['auto', 'Auto'], ['pdf', 'PDF'], ['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']] as const;

const APPEARANCE_SLIDERS = [
  { id: 'slider-opacity', label: 'Opacité', key: 'opacity', min: 0.06, max: 0.8, step: 0.01, fmt: (v: number) => `${Math.round(v * 100)} %` },
  { id: 'slider-angle', label: 'Inclinaison', key: 'angle', min: -60, max: 60, step: 1, fmt: (v: number) => `${v}°`, round: true },
  { id: 'slider-size', label: 'Taille du texte', key: 'fontScale', min: 0.55, max: 2.0, step: 0.05, fmt: (v: number) => `${Math.round(v * 100)} %` },
  { id: 'slider-spacing', label: 'Espacement des lignes', key: 'spacing', min: 1.8, max: 5.5, step: 0.1, fmt: (v: number) => `${v.toFixed(1)}×` },
] as const;

function RangeField({
  id, label, display, min, max, step, value, onChange,
}: {
  id: string; label: string; display: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void;
}) {
  return (
    <div className="field-group">
      <div className="field-label-row">
        <label htmlFor={id}>{label}</label>
        <span className="field-value">{display}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} />
    </div>
  );
}

function Segmented<T extends string>({
  options, value, onChange, extraClass = '',
}: {
  options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void; extraClass?: string;
}) {
  return (
    <div className={`segmented ${extraClass}`.trim()}>
      {options.map(([opt, label]) => (
        <button key={opt} type="button" className={`segmented-btn ${value === opt ? 'is-active' : ''}`} onClick={() => onChange(opt)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ControlsPanel({
  settings, onChange, onReset, activeDoc,
}: {
  settings: WatermarkSettings; onChange: (next: WatermarkSettings) => void; onReset: () => void; activeDoc: LoadedDocument;
}) {
  const [showAdvanced, setShowAdvanced] = useState(true);
  const update = <K extends keyof WatermarkSettings>(key: K, value: WatermarkSettings[K]) =>
    onChange({ ...settings, [key]: value });

  const isExportPdf = settings.exportFormat === 'pdf' || (settings.exportFormat === 'auto' && activeDoc.kind === 'pdf');
  const usesCompressionQuality =
    settings.exportFormat === 'jpeg' ||
    settings.exportFormat === 'webp' ||
    (settings.exportFormat === 'auto' && activeDoc.kind === 'image' && activeDoc.mimeType !== 'image/png') ||
    (isExportPdf && (activeDoc.kind === 'image' || settings.flattenPdf));

  return (
    <aside className="controls-panel" aria-label="Réglages du filigrane">
      <section className="panel-card">
        <div className="panel-header">
          <div className="panel-title">
            <Type size={16} />
            <h2>Texte du filigrane</h2>
          </div>
          <button type="button" className="btn-link" onClick={onReset} title="Revenir aux réglages par défaut">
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
            <button type="button" className="input-clear" onClick={() => update('text', '')} aria-label="Effacer le texte">
              <X size={15} />
            </button>
          )}
        </div>

        {!settings.text.trim() && (
          <p className="subtle-footnote" role="alert">
            Saisissez un texte de filigrane avant d’exporter (l’export sans filigrane est bloqué par sécurité).
          </p>
        )}

        <label className="toggle-row">
          <span className="toggle-label">
            <Calendar size={15} className="muted-icon" />
            <span>
              Ajouter la date du jour <span className="muted-pill">{formatFrenchDate()}</span>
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
            {TEXT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`chip ${settings.text.trim() === preset.text ? 'is-active' : ''}`}
                onClick={() => update('text', preset.text)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </section>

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
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor="watermark-color-picker">Couleur</label>
                <span className="field-value">{settings.color.toUpperCase()}</span>
              </div>
              <div className="color-row">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    className={`color-swatch ${settings.color.toLowerCase() === swatch.hex.toLowerCase() ? 'is-selected' : ''}`}
                    data-swatch={swatch.hex}
                    onClick={() => update('color', swatch.hex)}
                    title={swatch.label}
                    aria-label={swatch.label}
                  />
                ))}
                <label className="color-custom" title="Couleur personnalisée">
                  <input id="watermark-color-picker" type="color" value={settings.color} onChange={(e) => update('color', e.target.value)} />
                  <span>Autre</span>
                </label>
              </div>
            </div>

            {APPEARANCE_SLIDERS.map((s) => (
              <RangeField
                key={s.id}
                id={s.id}
                label={s.label}
                display={s.fmt(settings[s.key])}
                min={s.min}
                max={s.max}
                step={s.step}
                value={settings[s.key]}
                onChange={(v) => update(s.key, 'round' in s ? Math.round(v) : v)}
              />
            ))}

            {settings.opacity < 0.15 && (
              <p className="subtle-footnote" role="alert">
                Attention : une opacité inférieure à 15 % rend le filigrane très discret et plus facile à atténuer par réglage de contraste.
              </p>
            )}

            <div className="field-group">
              <div className="field-label-row">
                <span>Épaisseur</span>
              </div>
              <Segmented options={FONT_WEIGHTS} value={settings.fontWeight} onChange={(v) => update('fontWeight', v)} />
            </div>
          </div>
        )}
      </section>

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
            <Segmented options={EXPORT_FORMATS} value={settings.exportFormat} onChange={(v) => update('exportFormat', v)} extraClass="segmented-5" />
          </div>

          {isExportPdf && activeDoc.kind === 'pdf' && (
            <>
              <label className="toggle-row toggle-row-card">
                <div className="toggle-text-col">
                  <span className="toggle-title">Aplatir le PDF (anti-suppression)</span>
                  <span className="toggle-hint">
                    Fusionne le filigrane dans l’image des pages pour qu’il ne puisse pas être retiré avec un éditeur PDF.
                  </span>
                </div>
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={settings.flattenPdf}
                  onChange={(e) => update('flattenPdf', e.target.checked)}
                />
              </label>
              {!settings.flattenPdf && (
                <p className="subtle-footnote" role="alert">
                  Attention : sans aplatissement, le filigrane peut être retiré avec un éditeur PDF.
                </p>
              )}
            </>
          )}

          {usesCompressionQuality && (
            <RangeField
              id="slider-quality"
              label="Qualité d'image"
              display={`${Math.round(settings.jpegQuality * 100)} %`}
              min={0.65}
              max={0.98}
              step={0.01}
              value={settings.jpegQuality}
              onChange={(v) => update('jpegQuality', v)}
            />
          )}

          {settings.text === DEFAULT_SETTINGS.text &&
            settings.opacity === DEFAULT_SETTINGS.opacity &&
            settings.angle === DEFAULT_SETTINGS.angle && (
              <p className="subtle-footnote">
                Réglages par défaut équilibrés (noir, 25 %, 30°).
              </p>
            )}
        </div>
      </section>
    </aside>
  );
}
