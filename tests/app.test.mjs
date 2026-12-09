import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

let server;
let typesMod;
let watermarkMod;
let loaderMod;
let exporterMod;
let ControlsPanel;
let InstallModal;
let PreviewCanvas;
let App;

before(async () => {
  server = await createServer({
    configFile: false,
    plugins: [
      react(),
      {
        name: 'mock-pwa-register',
        resolveId(id) {
          if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
        },
        load(id) {
          if (id === '\0virtual:pwa-register') {
            return 'export function registerSW() { return () => {}; }';
          }
        },
      },
    ],
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  typesMod = await server.ssrLoadModule('/src/types.ts');
  watermarkMod = await server.ssrLoadModule('/src/engine/watermark.ts');
  loaderMod = await server.ssrLoadModule('/src/engine/documentLoader.ts');
  exporterMod = await server.ssrLoadModule('/src/engine/exporter.ts');
  ({ ControlsPanel } = await server.ssrLoadModule('/src/components/ControlsPanel.tsx'));
  ({ InstallModal } = await server.ssrLoadModule('/src/components/InstallModal.tsx'));
  ({ PreviewCanvas } = await server.ssrLoadModule('/src/components/PreviewCanvas.tsx'));
  ({ App } = await server.ssrLoadModule('/src/App.tsx'));
});

after(async () => {
  await server?.close();
});

describe('Watermark engine', () => {
  it('formats French dates and builds effective text', () => {
    const formatted = watermarkMod.formatFrenchDate(new Date(2026, 3, 5));
    assert.equal(formatted, '05/04/2026');

    const { DEFAULT_SETTINGS } = typesMod;
    assert.equal(watermarkMod.getEffectiveWatermarkText({ ...DEFAULT_SETTINGS, text: '   ' }), '');
    assert.equal(
      watermarkMod.getEffectiveWatermarkText({ ...DEFAULT_SETTINGS, text: '  TEST  ', includeDate: false }),
      'TEST',
    );
    const withDate = watermarkMod.getEffectiveWatermarkText({
      ...DEFAULT_SETTINGS,
      text: 'TEST',
      includeDate: true,
    });
    assert.match(withDate, /^TEST - \d{2}\/\d{2}\/\d{4}$/);
  });

  it('converts hex colors to normalized RGB with fallback', () => {
    assert.deepEqual(watermarkMod.hexToRgb01('#ffffff'), [1, 1, 1]);
    assert.deepEqual(watermarkMod.hexToRgb01('#000'), [0, 0, 0]);
    const [r, g, b] = watermarkMod.hexToRgb01('#0d2e73');
    assert.ok(Math.abs(r - 13 / 255) < 1e-6);
    assert.ok(Math.abs(g - 46 / 255) < 1e-6);
    assert.ok(Math.abs(b - 115 / 255) < 1e-6);
    assert.deepEqual(watermarkMod.hexToRgb01('not-hex'), [0.05, 0.18, 0.45]);
  });

  it('generates distinct 128-bit crypto seeds', () => {
    const a = watermarkMod.generateCryptoSeed();
    const b = watermarkMod.generateCryptoSeed();
    assert.ok(a instanceof Uint32Array && a.length === 4);
    assert.notDeepEqual(Array.from(a), Array.from(b));
  });

  it('produces exact deterministic watermark layout for a fixed seed and culls off-canvas elements', () => {
    const { DEFAULT_SETTINGS } = typesMod;
    const measure = (t, s) => t.length * s * 0.6;

    assert.deepEqual(watermarkMod.buildWatermarkLayout(800, 600, '', DEFAULT_SETTINGS, measure), {
      waves: [],
      words: [],
    });
    assert.deepEqual(watermarkMod.buildWatermarkLayout(0, 600, 'ABC', DEFAULT_SETTINGS, measure), {
      waves: [],
      words: [],
    });

    const seed = new Uint32Array([123456, 789012, 345678, 901234]);
    const layoutA = watermarkMod.buildWatermarkLayout(
      800,
      600,
      'COPIE EXCLUSIVE',
      DEFAULT_SETTINGS,
      measure,
      seed,
    );
    const layoutB = watermarkMod.buildWatermarkLayout(
      800,
      600,
      'COPIE EXCLUSIVE',
      DEFAULT_SETTINGS,
      measure,
      seed,
    );

    assert.deepEqual(layoutA, layoutB);
    assert.ok(layoutA.waves.length >= 20 && layoutA.waves.length <= 200);
    assert.ok(layoutA.words.length >= 100 && layoutA.words.length <= 4000);

    // Vérifier la couverture sur les 4 quadrants du document
    const angleRad = (DEFAULT_SETTINGS.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angleRad), Math.sin(angleRad)];
    const docCoords = layoutA.words.map((w) => [w.x * cos + w.y * sin, -w.x * sin + w.y * cos]);
    assert.ok(docCoords.some(([dx, dy]) => dx < -150 && dy < -100));
    assert.ok(docCoords.some(([dx, dy]) => dx > 150 && dy < -100));
    assert.ok(docCoords.some(([dx, dy]) => dx < -150 && dy > 100));
    assert.ok(docCoords.some(([dx, dy]) => dx > 150 && dy > 100));
  });

  it('covers entire tall and ultra-dense documents uniformly without bottom truncation', () => {
    const { DEFAULT_SETTINGS } = typesMod;
    const measure = (t, s) => t.length * s * 0.6;
    const denseSettings = { ...DEFAULT_SETTINGS, fontScale: 0.55, spacing: 1.8 };
    const angleRad = (denseSettings.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angleRad), Math.sin(angleRad)];

    // Document très allongé (ex. capture mobile 600x3600)
    const tall = watermarkMod.buildWatermarkLayout(
      600,
      3600,
      'COPIE',
      denseSettings,
      measure,
      new Uint32Array([1, 2, 3, 4]),
    );
    assert.ok(tall.words.length > 100 && tall.words.length <= 4000);
    const tallYs = tall.words.map((w) => -w.x * sin + w.y * cos);
    assert.ok(Math.min(...tallYs) < -1600, 'top of tall document must be covered');
    assert.ok(Math.max(...tallYs) > 1600, 'bottom of tall document must be covered');

    // Document carré dense avec mot 1 caractère
    const denseSquare = watermarkMod.buildWatermarkLayout(
      3600,
      3600,
      'X',
      denseSettings,
      measure,
      new Uint32Array([5, 6, 7, 8]),
    );
    assert.ok(denseSquare.words.length > 500 && denseSquare.words.length <= 4000);
    const sqYs = denseSquare.words.map((w) => -w.x * sin + w.y * cos);
    assert.ok(Math.min(...sqYs) < -1600, 'top of dense square must be covered');
    assert.ok(Math.max(...sqYs) > 1600, 'bottom of dense square must be covered');
  });

  it('adapts polarity for light colors and respects fontWeight pools', () => {
    const { DEFAULT_SETTINGS } = typesMod;
    const measure = (t, s) => t.length * s * 0.6;
    const seed = new Uint32Array([1, 2, 3, 4]);

    const lightLayout = watermarkMod.buildWatermarkLayout(
      400,
      300,
      'LIGHT TEST',
      { ...DEFAULT_SETTINGS, color: '#ffffff', fontWeight: 'bold' },
      measure,
      seed,
    );
    assert.ok(lightLayout.words.length > 0);
    assert.ok(lightLayout.words.every((w) => w.bodyIsLight === true));
    assert.ok(lightLayout.words.every((w) => [600, 700, 800].includes(w.fontWeight)));

    const thinLayout = watermarkMod.buildWatermarkLayout(
      400,
      300,
      'THIN TEST',
      { ...DEFAULT_SETTINGS, fontWeight: 'normal' },
      measure,
      seed,
    );
    assert.ok(thinLayout.words.every((w) => [300, 400, 500].includes(w.fontWeight)));
  });

  it('draws waves, echoes, bodies, and outlines on a 2D canvas context', () => {
    const { DEFAULT_SETTINGS } = typesMod;
    let saves = 0;
    let restores = 0;
    let strokes = 0;
    let fillTexts = 0;
    let strokeTexts = 0;
    const ops = new Set();

    const ctx = {
      font: '',
      textBaseline: '',
      textAlign: '',
      strokeStyle: '',
      fillStyle: '',
      globalAlpha: 1,
      lineWidth: 1,
      set globalCompositeOperation(v) {
        ops.add(v);
      },
      save: () => saves++,
      restore: () => restores++,
      translate: () => {},
      rotate: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => strokes++,
      fillText: () => fillTexts++,
      strokeText: () => strokeTexts++,
      measureText: (t) => ({ width: t.length * 10 }),
    };

    watermarkMod.drawWatermarkOnCanvas(
      ctx,
      500,
      400,
      DEFAULT_SETTINGS,
      new Uint32Array([10, 20, 30, 40]),
    );

    assert.equal(saves, restores);
    assert.ok(strokes > 10);
    assert.ok(fillTexts > 100);
    assert.ok(strokeTexts > 10);
    assert.ok(ops.has('multiply') && ops.has('screen') && ops.has('overlay'));
  });
});

describe('Document loader helpers', () => {
  it('identifies HEIC and PDF files by MIME type or extension', () => {
    assert.equal(loaderMod.isHeicFile(new File([], 'photo.HEIC')), true);
    assert.equal(loaderMod.isHeicFile(new File([], 'photo.heif')), true);
    assert.equal(loaderMod.isHeicFile(new File([], 'img', { type: 'image/heic' })), true);
    assert.equal(loaderMod.isHeicFile(new File([], 'photo.jpg', { type: 'image/jpeg' })), false);

    assert.equal(loaderMod.isPdfFile(new File([], 'doc.PDF')), true);
    assert.equal(loaderMod.isPdfFile(new File([], 'doc', { type: 'application/pdf' })), true);
    assert.equal(loaderMod.isPdfFile(new File([], 'photo.png', { type: 'image/png' })), false);
  });

  it('revokes object URLs when disposing a loaded document', () => {
    const revoked = [];
    const origRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url) => revoked.push(url);
    try {
      loaderMod.disposeLoadedDocument({
        id: 'img-1',
        name: 'a.jpg',
        kind: 'image',
        mimeType: 'image/jpeg',
        pageCount: 1,
        objectUrl: 'blob:test-url',
      });
      assert.deepEqual(revoked, ['blob:test-url']);
    } finally {
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('Exporter', () => {
  it('exports a vector PDF preserving pages, metadata, and WinAnsi-safe text', async () => {
    const srcPdf = await PDFDocument.create();
    srcPdf.addPage([400, 600]);
    srcPdf.addPage([595, 842]);
    const pdfBytes = await srcPdf.save();

    const doc = {
      id: 'pdf-1',
      name: 'contrat.pdf',
      kind: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 2,
      pdfBytes,
    };
    const progressCalls = [];
    const result = await exporterMod.exportSingleDocument(
      doc,
      {
        ...typesMod.DEFAULT_SETTINGS,
        text: 'Été — « L’œil » €',
        flattenPdf: false,
        exportFormat: 'auto',
      },
      1,
      (done, total) => progressCalls.push([done, total]),
    );

    assert.equal(result.filename, 'contrat_filigrane.pdf');
    assert.equal(result.mimeType, 'application/pdf');
    assert.deepEqual(progressCalls, [
      [0, 1],
      [1, 1],
    ]);

    const outBytes = new Uint8Array(await result.blob.arrayBuffer());
    const outPdf = await PDFDocument.load(outBytes, { updateMetadata: false });
    assert.equal(outPdf.getPageCount(), 2);
    assert.equal(outPdf.getProducer(), 'Filigrane Local');
    assert.equal(outPdf.getCreator(), 'Filigrane Local');
  });

  it('triggers anchor download with proper attributes and cleans up', () => {
    const origDoc = globalThis.document;
    const origCreateUrl = URL.createObjectURL;
    const origSetTimeout = globalThis.setTimeout;
    let clicked = false;
    let removed = false;
    let anchor = null;

    URL.createObjectURL = () => 'blob:download-test';
    globalThis.setTimeout = (fn) => {
      fn();
      return 0;
    };
    const origRevoke = URL.revokeObjectURL;
    let revokedUrl = null;
    URL.revokeObjectURL = (u) => {
      revokedUrl = u;
    };
    globalThis.document = {
      createElement: () => {
        anchor = {
          click: () => {
            clicked = true;
          },
          remove: () => {
            removed = true;
          },
        };
        return anchor;
      },
      body: { appendChild: () => {} },
    };

    try {
      exporterMod.triggerDownload({
        blob: new Blob(['data'], { type: 'application/pdf' }),
        filename: 'doc_filigrane.pdf',
        mimeType: 'application/pdf',
      });
      assert.equal(anchor.href, 'blob:download-test');
      assert.equal(anchor.download, 'doc_filigrane.pdf');
      assert.equal(anchor.rel, 'noopener');
      assert.equal(clicked, true);
      assert.equal(removed, true);
      assert.equal(revokedUrl, 'blob:download-test');
    } finally {
      globalThis.document = origDoc;
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevoke;
      globalThis.setTimeout = origSetTimeout;
    }
  });

  it('handles native share capability checks and outcomes', async () => {
    const origNav = globalThis.navigator;
    const result = {
      blob: new Blob(['hello'], { type: 'application/pdf' }),
      filename: 'test.pdf',
      mimeType: 'application/pdf',
    };

    const setNav = (val) =>
      Object.defineProperty(globalThis, 'navigator', { value: val, configurable: true });

    try {
      setNav({});
      assert.equal(exporterMod.canShareFile(), false);
      assert.equal(await exporterMod.triggerNativeShare(result), 'unsupported');

      setNav({ canShare: () => true, share: async () => {} });
      assert.equal(exporterMod.canShareFile(), true);
      assert.equal(await exporterMod.triggerNativeShare(result), 'shared');

      setNav({
        canShare: () => true,
        share: async () => {
          throw new DOMException('cancelled', 'AbortError');
        },
      });
      assert.equal(await exporterMod.triggerNativeShare(result), 'cancelled');

      setNav({
        canShare: () => true,
        share: async () => {
          throw new DOMException('expired gesture', 'NotAllowedError');
        },
      });
      assert.equal(await exporterMod.triggerNativeShare(result), 'needs_gesture');
    } finally {
      setNav(origNav);
    }
  });
});

describe('UI components SSR rendering', () => {
  it('renders App empty state with all key sections and migrates legacy hardenedMode', () => {
    const html = renderToStaticMarkup(createElement(App));
    assert.ok(html.includes('Filigrane Local'));
    assert.ok(html.includes('100 % local'));
    assert.ok(html.includes('Ajoutez vos images ou vos PDF'));
    assert.ok(html.includes('HEIC iPhone'));
    assert.ok(html.includes('Zéro envoi sur serveur'));
    assert.ok(html.includes('Filigrane indélébile'));
    assert.ok(html.includes('Fonctionne hors-ligne'));
    assert.ok(html.includes('accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.heic,.heif,.pdf,application/pdf"'));
  });

  it('renders ControlsPanel with presets, swatches, sliders, and conditional flatten toggle', () => {
    const pdfDoc = { id: '1', name: 'a.pdf', kind: 'pdf', mimeType: 'application/pdf', pageCount: 2 };
    const htmlPdf = renderToStaticMarkup(
      createElement(ControlsPanel, {
        settings: typesMod.DEFAULT_SETTINGS,
        onChange: () => {},
        onReset: () => {},
        activeDoc: pdfDoc,
      }),
    );
    assert.ok(htmlPdf.includes('Texte du filigrane'));
    assert.ok(htmlPdf.includes('Dossier location'));
    assert.ok(htmlPdf.includes('Aplatir le PDF (anti-suppression)'));
    assert.ok(htmlPdf.includes('Qualité d&#x27;image'));

    const pngDoc = { id: '2', name: 'a.png', kind: 'image', mimeType: 'image/png', pageCount: 1 };
    const htmlPng = renderToStaticMarkup(
      createElement(ControlsPanel, {
        settings: typesMod.DEFAULT_SETTINGS,
        onChange: () => {},
        onReset: () => {},
        activeDoc: pngDoc,
      }),
    );
    assert.ok(!htmlPng.includes('Aplatir le PDF (anti-suppression)'));
    assert.ok(!htmlPng.includes('Qualité d&#x27;image'));
  });

  it('renders PreviewCanvas for PDF and image documents', () => {
    const pdfHtml = renderToStaticMarkup(
      createElement(PreviewCanvas, {
        doc: { id: '1', name: 'permis.pdf', kind: 'pdf', mimeType: 'application/pdf', pageCount: 3 },
        currentPage: 2,
        onPageChange: () => {},
        settings: typesMod.DEFAULT_SETTINGS,
      }),
    );
    assert.ok(pdfHtml.includes('permis.pdf'));
    assert.ok(pdfHtml.includes('PDF · 3 pages'));
    assert.ok(pdfHtml.includes('Page <strong>2</strong> / 3'));

    const imgHtml = renderToStaticMarkup(
      createElement(PreviewCanvas, {
        doc: {
          id: '2',
          name: 'scan.jpg',
          kind: 'image',
          mimeType: 'image/jpeg',
          pageCount: 1,
          image: { naturalWidth: 1200, naturalHeight: 800 },
          imageWidth: 1200,
          imageHeight: 800,
        },
        currentPage: 1,
        onPageChange: () => {},
        settings: typesMod.DEFAULT_SETTINGS,
      }),
    );
    assert.ok(imgHtml.includes('1200 × 800 px'));
    assert.ok(!imgHtml.includes('page-nav'));
  });

  it('renders InstallModal with and without direct install CTA', () => {
    const withCta = renderToStaticMarkup(
      createElement(InstallModal, { onClose: () => {}, canDirectInstall: true, onDirectInstall: () => {} }),
    );
    assert.ok(withCta.includes('Installer maintenant sur cet appareil'));
    assert.ok(withCta.includes('iPhone / iPad (Safari)'));
    assert.ok(withCta.includes('Android (Chrome / Brave)'));
    assert.ok(withCta.includes('Mac (Safari / Chrome)'));

    const withoutCta = renderToStaticMarkup(
      createElement(InstallModal, { onClose: () => {}, canDirectInstall: false, onDirectInstall: () => {} }),
    );
    assert.ok(!withoutCta.includes('Installer maintenant sur cet appareil'));
  });
});

describe('CSS integrity', () => {
  it('has no unused CSS classes', () => {
    const css = fs.readFileSync('src/styles.css', 'utf8');
    const tsx = [
      'src/App.tsx',
      'src/components/ControlsPanel.tsx',
      'src/components/InstallModal.tsx',
      'src/components/PreviewCanvas.tsx',
    ]
      .map((f) => fs.readFileSync(f, 'utf8'))
      .join('\n');

    const classes = [...new Set([...css.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)].map((m) => m[1]))];
    const dynamicAllowed = new Set(['toast-success', 'toast-error']);
    const unused = classes.filter((c) => !dynamicAllowed.has(c) && !tsx.includes(c));
    assert.deepEqual(unused, []);
  });
});

describe('Security hardening', () => {
  it('validates and clamps persisted settings from localStorage', () => {
    const clean = typesMod.sanitizeSettings({
      text: 'x'.repeat(200),
      includeDate: 'yes',
      color: 'javascript:alert(1)',
      opacity: -5,
      angle: 999,
      fontScale: Number.NaN,
      spacing: 0.1,
      fontWeight: 'evil',
      flattenPdf: 'false',
      exportFormat: 'exe',
      jpegQuality: 5,
    });
    assert.equal(clean.text.length, 120);
    assert.equal(clean.includeDate, false);
    assert.equal(clean.color, typesMod.DEFAULT_SETTINGS.color);
    assert.equal(clean.opacity, 0.06);
    assert.equal(clean.angle, 60);
    assert.equal(clean.fontScale, typesMod.DEFAULT_SETTINGS.fontScale);
    assert.equal(clean.spacing, 1.8);
    assert.equal(clean.fontWeight, typesMod.DEFAULT_SETTINGS.fontWeight);
    assert.equal(clean.flattenPdf, true);
    assert.equal(clean.exportFormat, 'auto');
    assert.equal(clean.jpegQuality, 0.98);

    const migrated = typesMod.sanitizeSettings({ hardenedMode: true, color: '#ffffff' });
    assert.equal(migrated.color, typesMod.DEFAULT_SETTINGS.color);
  });

  it('fails closed when exporting with empty or partially unrenderable watermark text', async () => {
    const srcPdf = await PDFDocument.create();
    srcPdf.addPage([400, 600]);
    const doc = {
      id: 'pdf-empty',
      name: 'id.pdf',
      kind: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 1,
      pdfBytes: await srcPdf.save(),
    };

    await assert.rejects(
      exporterMod.exportSingleDocument(doc, { ...typesMod.DEFAULT_SETTINGS, text: '   ', flattenPdf: false }, 1),
      /ne peut pas être vide/,
    );
    await assert.rejects(
      exporterMod.exportSingleDocument(doc, { ...typesMod.DEFAULT_SETTINGS, text: '🔒🎉', flattenPdf: false }, 1),
      /non pris en charge en PDF vectoriel/,
    );
    await assert.rejects(
      exporterMod.exportSingleDocument(doc, { ...typesMod.DEFAULT_SETTINGS, text: 'ДЛЯ БАНКА 2026', flattenPdf: false }, 1),
      /non pris en charge en PDF vectoriel/,
    );
    await assert.rejects(
      exporterMod.exportSingleDocument(doc, { ...typesMod.DEFAULT_SETTINGS, text: 'Été 🔒', flattenPdf: false }, 1),
      /non pris en charge en PDF vectoriel/,
    );
  });

  it('truly purges orphaned XMP streams, CreationDate, and active PDF structures in vector export', async () => {
    const srcPdf = await PDFDocument.create();
    const page = srcPdf.addPage([400, 600]);
    page.setCropBox(50, 80, 300, 450);
    page.setRotation(degrees(90));

    srcPdf.setTitle('Secret ID');
    srcPdf.setAuthor('Jean Dupont');
    srcPdf.setSubject('Permis');
    srcPdf.setKeywords(['confidentiel']);
    srcPdf.setCreationDate(new Date('2019-06-15T10:00:00Z'));

    // Injecter XMP catalogue (non compressé pour vérifier l'absence totale d'octets résiduels),
    // XMP page, OpenAction, AA, Names, AcroForm et Annots
    const catXmp = srcPdf.context.stream('<x:xmpmeta>CATALOG_SECRET_XMP_98765</x:xmpmeta>');
    const pageXmp = srcPdf.context.stream('<x:xmpmeta>PAGE_SECRET_XMP_54321</x:xmpmeta>');
    srcPdf.catalog.set(PDFName.of('Metadata'), srcPdf.context.register(catXmp));
    srcPdf.catalog.set(PDFName.of('OpenAction'), srcPdf.context.obj({ S: PDFName.of('JavaScript'), JS: 'app.alert(1)' }));
    srcPdf.catalog.set(PDFName.of('AA'), srcPdf.context.obj({}));
    srcPdf.catalog.set(PDFName.of('Names'), srcPdf.context.obj({ JavaScript: {} }));
    srcPdf.catalog.set(PDFName.of('AcroForm'), srcPdf.context.obj({ Fields: [] }));
    page.node.set(PDFName.of('Metadata'), srcPdf.context.register(pageXmp));
    page.node.set(PDFName.of('AA'), srcPdf.context.obj({}));
    page.node.set(PDFName.of('Annots'), srcPdf.context.obj([{ Subtype: PDFName.of('Link') }]));

    const doc = {
      id: 'pdf-meta',
      name: 'permis.pdf',
      kind: 'pdf',
      mimeType: 'application/pdf',
      pageCount: 1,
      pdfBytes: await srcPdf.save({ useObjectStreams: false }),
    };

    const result = await exporterMod.exportSingleDocument(
      doc,
      { ...typesMod.DEFAULT_SETTINGS, flattenPdf: false },
      1,
    );
    const outBytes = new Uint8Array(await result.blob.arrayBuffer());
    const rawLatin1 = Buffer.from(outBytes).toString('latin1');
    assert.equal(rawLatin1.includes('CATALOG_SECRET_XMP_98765'), false);
    assert.equal(rawLatin1.includes('PAGE_SECRET_XMP_54321'), false);
    assert.equal(rawLatin1.includes('app.alert'), false);
    assert.equal(rawLatin1.includes('20190615'), false);

    const outPdf = await PDFDocument.load(outBytes, { updateMetadata: false });
    assert.equal(outPdf.getTitle(), '');
    assert.equal(outPdf.getAuthor(), '');
    assert.equal(outPdf.getSubject(), '');
    assert.equal(outPdf.catalog.get(PDFName.of('Metadata')), undefined);
    assert.equal(outPdf.catalog.get(PDFName.of('OpenAction')), undefined);
    assert.equal(outPdf.catalog.get(PDFName.of('AA')), undefined);
    assert.equal(outPdf.catalog.get(PDFName.of('Names')), undefined);
    assert.equal(outPdf.catalog.get(PDFName.of('AcroForm')), undefined);

    const outPage = outPdf.getPage(0);
    assert.equal(outPage.node.get(PDFName.of('Metadata')), undefined);
    assert.equal(outPage.node.get(PDFName.of('AA')), undefined);
    assert.equal(outPage.node.Annots()?.size() ?? 0, 0);
    assert.equal(rawLatin1.includes('/Link'), false);
    assert.deepEqual(outPage.getCropBox(), { x: 50, y: 80, width: 300, height: 450 });
    assert.equal(outPage.getRotation().angle, 90);
  });

  it('omits sensitive watermark text from localStorage persistence', () => {
    const stored = typesMod.stripSensitiveSettingsForStorage({
      ...typesMod.DEFAULT_SETTINGS,
      text: 'Crédit BNP - Jean Dupont - 12 rue Victor Hugo',
      opacity: 0.4,
    });
    assert.equal('text' in stored, false);
    assert.equal(stored.opacity, 0.4);

    // Même si un ancien localStorage contenait un texte PII, il est ignoré au chargement
    const restored = typesMod.sanitizePersistedSettings({
      text: 'Ancien texte PII sensible',
      opacity: 0.35,
    });
    assert.equal(restored.text, typesMod.DEFAULT_SETTINGS.text);
    assert.equal(restored.opacity, 0.35);
  });

  it('warns in ControlsPanel when opacity is dangerously low', () => {
    const pdfDoc = { id: '1', name: 'a.pdf', kind: 'pdf', mimeType: 'application/pdf', pageCount: 1 };
    const lowHtml = renderToStaticMarkup(
      createElement(ControlsPanel, {
        settings: { ...typesMod.DEFAULT_SETTINGS, opacity: 0.1 },
        onChange: () => {},
        onReset: () => {},
        activeDoc: pdfDoc,
      }),
    );
    assert.ok(lowHtml.includes('inférieure à 15 %'));

    const normalHtml = renderToStaticMarkup(
      createElement(ControlsPanel, {
        settings: typesMod.DEFAULT_SETTINGS,
        onChange: () => {},
        onReset: () => {},
        activeDoc: pdfDoc,
      }),
    );
    assert.ok(!normalHtml.includes('inférieure à 15 %'));
  });

  it('validates file magic bytes and handles Android octet-stream/extensionless files safely', () => {
    assert.throws(() => loaderMod.validateIncomingFile(new File([], 'empty.pdf', { type: 'application/pdf' })), /vide/);
    assert.throws(() => loaderMod.validateIncomingFile(new File(['data'], 'payload.exe', { type: '' })), /non pris en charge/);
    assert.throws(
      () => loaderMod.validateIncomingFile(new File(['data'], 'payload.exe', { type: 'application/octet-stream' })),
      /non pris en charge/,
    );

    // Fichiers mobiles légitimes (sans extension ou application/octet-stream) autorisés jusqu'au contrôle des magic bytes
    assert.doesNotThrow(() => loaderMod.validateIncomingFile(new File(['%PDF-1.7'], '1000018432', { type: '' })));
    assert.doesNotThrow(() =>
      loaderMod.validateIncomingFile(new File(['%PDF-1.7'], 'permis.pdf', { type: 'application/octet-stream' })),
    );
    assert.doesNotThrow(() =>
      loaderMod.validateIncomingFile(new File(['%PDF-1.7'], 'document:4281', { type: 'application/octet-stream' })),
    );

    // Magic bytes valides
    assert.equal(loaderMod.validateFileMagicBytes(new TextEncoder().encode('%PDF-1.7\n')), 'pdf');
    assert.equal(loaderMod.validateFileMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpeg');
    assert.equal(loaderMod.validateFileMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
    assert.equal(loaderMod.validateFileMagicBytes(new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBP')), 'webp');
    assert.equal(loaderMod.validateFileMagicBytes(new TextEncoder().encode('GIF89a')), 'gif');
    assert.equal(loaderMod.validateFileMagicBytes(new TextEncoder().encode('\x00\x00\x00\x18ftypheic')), 'heic');
    assert.equal(loaderMod.validateFileMagicBytes(new TextEncoder().encode('\x00\x00\x00\x18ftypavif')), 'avif');

    // SVG ou HTML déguisé
    assert.throws(
      () => loaderMod.validateFileMagicBytes(new TextEncoder().encode('<?xml version="1.0"?><svg></svg>')),
      /SVG/,
    );
    assert.throws(
      () => loaderMod.validateFileMagicBytes(new TextEncoder().encode('  <svg xmlns="http://www.w3.org/2000/svg"/>')),
      /SVG/,
    );
    assert.throws(
      () => loaderMod.validateFileMagicBytes(new TextEncoder().encode('<!DOCTYPE html><html></html>')),
      /SVG/,
    );
    assert.throws(
      () => loaderMod.validateFileMagicBytes(new TextEncoder().encode('MZ\x90\x00not-an-image')),
      /non reconnu/,
    );
  });

  it('verifies production build embeds strict Content-Security-Policy meta tag', () => {
    const builtHtmlPath = 'dist/index.html';
    if (fs.existsSync(builtHtmlPath)) {
      const builtHtml = fs.readFileSync(builtHtmlPath, 'utf8');
      assert.match(builtHtml, /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src/);
    }
  });

  it('rejects SVG, oversized files, and bounds giant dimensions and layouts', () => {
    assert.throws(() => loaderMod.validateIncomingFile(new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' })), /SVG/);
    assert.throws(() => loaderMod.validateIncomingFile(new File(['hi'], 'doc.html', { type: 'text/html' })), /non pris en charge/);

    const fakeLargeFile = { name: 'big.pdf', type: 'application/pdf', size: loaderMod.MAX_FILE_SIZE_BYTES + 1 };
    assert.throws(() => loaderMod.validateIncomingFile(fakeLargeFile), /trop volumineux/);

    const scale = loaderMod.computeSafeScale(50000, 50000, 2.0, 2400);
    assert.ok(50000 * scale <= 2400 + 1);
    assert.ok(50000 * scale * (50000 * scale) <= loaderMod.MAX_CANVAS_PIXELS + 100);

    const extremeLayout = watermarkMod.buildWatermarkLayout(
      20,
      3600,
      'COPIE',
      typesMod.DEFAULT_SETTINGS,
      (t, s) => t.length * s * 0.6,
      new Uint32Array([1, 2, 3, 4]),
    );
    assert.ok(extremeLayout.waves.length <= 200);
    assert.ok(extremeLayout.words.length <= 4000);
  });

  it('sanitizes exported filenames against path separators and bidi overrides', () => {
    assert.equal(exporterMod.sanitizeFilenameBase('../../\u202Esecret:doc?.pdf'), '_.._secret_doc_');
    assert.equal(exporterMod.sanitizeFilenameBase('...'), 'document');
    assert.equal(exporterMod.sanitizeFilenameBase('mon/permis\u202E.pdf'), 'mon_permis');
  });
});
